// `/home`: what needs me, anywhere (journeys: Home) — Continue, Needs you,
// your cards and recent boards, across every workspace.
import { Title } from '@solidjs/meta';
import { For, Show, createMemo, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { Page } from '../../components/frame/Page';
import { Block, BlockFailure, LIST, ROW, createBlockRead } from '../../components/home/Block';
import { useBoards } from '../../components/frame/boards-context';
import { SignedInOnly } from '../../components/home/SignedInOnly';
import { PasskeyPrompt } from '../../components/PasskeyPrompt';
import { OfflineNote } from '../../components/OfflineNote';
import { CreateWorkspaceCard } from '../../components/dashboard/CreateWorkspaceCard';
import { EmptyState } from '../../components/ui/States';
import { myCards } from '../../lib/activity';
import { getMe, type MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen } from '../../lib/inbox-seen';
import { boardPath, workspacePath } from '../../lib/nav/addresses';
import { loadPlaces, places } from '../../lib/nav/places';
import {
  hrefToPath,
  isChatRow,
  notificationHref,
  notificationLine,
} from '../../lib/notification-text';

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
  onSettled(() => {
    void loadPlaces();
  });

  const last = () => places()[0];
  const needsMe = () =>
    inboxRows()
      .filter((row) => !isRowSeen(row) && !isChatRow(row))
      .slice(0, 5);
  /** Boards used lately, newest first, with their live names. */
  const recent = () => {
    const all = boards()?.allBoards() ?? [];
    const ids = [...new Set(places().map((place) => place.boardId))];
    return ids.flatMap((id) => all.find((board) => board.id === id) ?? []).slice(0, 6);
  };
  const noWorkspace = () => boards() !== null && boards()!.workspaces().length === 0;

  return (
    <Page>
      <Title>Home - {brand.name}</Title>
      <h1 class="text-2xl font-semibold tracking-tight">Home</h1>
      <OfflineNote label="You’re offline: this is what was saved on this device" />
      <Show when={me()}>{(profile) => <PasskeyPrompt profile={profile} />}</Show>

      <Show when={noWorkspace()}>
        <CreateWorkspaceCard onCreated={(id) => navigate(workspacePath(id))} />
      </Show>

      <Show when={last()}>
        {(place) => (
          <Block title="Continue">
            <div class={LIST}>
              <a href={place().href} class={ROW}>
                <span class="truncate font-medium">{place().title}</span>
                <span class="truncate text-orb-text-3">{place().context}</span>
              </a>
            </div>
          </Block>
        )}
      </Show>

      <Block title="Needs you">
        <Show
          when={needsMe().length > 0}
          fallback={<EmptyState icon="check-circle" title="You're caught up" />}
        >
          <ul class={LIST}>
            <For each={needsMe()}>
              {(row) => (
                <li>
                  <a href={hrefToPath(notificationHref(row))} class={ROW}>
                    <span class="truncate">{notificationLine(row, me()?.id ?? null).text}</span>
                  </a>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Block>

      <BlockFailure when={cards.failed()} what="your cards" onRetry={cards.retry} />
      <Show when={(cards.data()?.length ?? 0) > 0}>
        <Block title="Your cards">
          <ul class={LIST}>
            <For each={cards.data() ?? []}>
              {(card) => (
                <li>
                  <a href={`${boardPath(card.board_id)}?card=${card.id}`} class={ROW}>
                    <span class="text-orb-text-3 tabular-nums">#{card.number}</span>
                    <span class="min-w-0 flex-1 truncate">{card.title}</span>
                    <Show when={card.priority}>
                      <span class="text-orb-sm text-orb-text-2 capitalize">{card.priority}</span>
                    </Show>
                    <span class="truncate text-orb-sm text-orb-text-3">{card.board_name}</span>
                  </a>
                </li>
              )}
            </For>
          </ul>
        </Block>
      </Show>

      <Show when={recent().length > 0}>
        <Block title="Recent boards">
          <ul class={LIST}>
            <For each={recent()}>
              {(board) => (
                <li>
                  <a href={boardPath(board.id)} class={ROW}>
                    <span class="truncate">{board.name}</span>
                  </a>
                </li>
              )}
            </For>
          </ul>
        </Block>
      </Show>
    </Page>
  );
}
