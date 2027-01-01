// `/home`: what needs me, anywhere (journeys: Home) — Needs you and your cards,
// across the account. Direct messages and recent boards are in the left pane.
import { Title } from '@solidjs/meta';
import { For, Show, createMemo } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { Page } from '../../components/frame/Page';
import { Block, BlockFailure, LIST, ROW, createBlockRead } from '../../components/home/Block';
import { useBoards } from '../../components/frame/boards-context';
import { SignedInOnly } from '../../components/home/SignedInOnly';
import { PasskeyPrompt } from '../../components/PasskeyPrompt';
import { OfflineNote } from '../../components/OfflineNote';
import { CreateWorkspaceCard } from '../../components/dashboard/CreateWorkspaceCard';
import { NeedsYou } from '../../components/home/NeedsYou';
import { CardRow } from '../../components/members/CardRow';
import { myCards } from '../../lib/activity';
import { getMe, type MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { boardPath, workspacePath } from '../../lib/nav/addresses';

export default function HomePage() {
  const me = createMemo(() => getMe());
  return (
    <SignedInOnly me={me}>
      <Home me={me} />
    </SignedInOnly>
  );
}

function Home(props: { me: () => MeProfile | null }) {
  const me = () => props.me();
  const navigate = useNavigate();
  const boards = useBoards();
  const cards = createBlockRead(
    () => 'mine',
    () => myCards(),
  );
  const noWorkspace = () => boards() !== null && boards()!.workspaces().length === 0;

  return (
    <Page>
      <Title>Home - {brand.name}</Title>
      <h1 class="text-orb-xl font-semibold text-orb-text">Home</h1>
      <OfflineNote label="You’re offline: this is what was saved on this device" />
      <Show when={me()}>
        {(profile) => (
          <div class="mt-orb-4">
            <PasskeyPrompt profile={profile} />
          </div>
        )}
      </Show>

      <Show when={noWorkspace()}>
        <CreateWorkspaceCard onCreated={(id) => navigate(workspacePath(id))} />
      </Show>

      <NeedsYou meId={me()?.id ?? null} />

      <BlockFailure when={cards.failed()} what="your cards" onRetry={cards.retry} />
      <Show when={(cards.data()?.length ?? 0) > 0}>
        <Block title="Your cards">
          <ul class={LIST}>
            <For each={cards.data() ?? []}>
              {(card) => (
                <CardRow
                  id={card.id}
                  href={`${boardPath(card.board_id)}?card=${card.id}`}
                  number={card.number}
                  title={card.title}
                  where={card.board_name}
                  priority={card.priority}
                />
              )}
            </For>
          </ul>
        </Block>
      </Show>
    </Page>
  );
}
