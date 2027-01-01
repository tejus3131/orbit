// `/home`: where Orbit opens (ADR-0060). Your workspaces, then what needs you
// and your cards across all of them; beside that, messages, boards you used
// lately and the blog. This page has no left pane.
import { Title } from '@solidjs/meta';
import { For, Show, createMemo, lazy } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { Page } from '../../components/frame/Page';
import { Block, BlockFailure, LIST, createBlockRead } from '../../components/home/Block';
import { useBoards } from '../../components/frame/boards-context';
import { SignedInOnly } from '../../components/home/SignedInOnly';
import { PasskeyPrompt } from '../../components/PasskeyPrompt';
import { OfflineNote } from '../../components/OfflineNote';
import { CreateWorkspaceCard } from '../../components/dashboard/CreateWorkspaceCard';
import { Skeleton } from '../../components/ui/Feedback';
import { Workspaces } from '../../components/home/Workspaces';
import { LazyPanel } from '../../components/LazyPanel';
import { SectionHead } from '../../components/frame/SectionHead';
import { NeedsYou } from '../../components/home/NeedsYou';
import { CardRow } from '../../components/members/CardRow';
import { myCards } from '../../lib/activity';
import { getMe, type MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { BLOG, postPath, posts } from '../../lib/blog';
import {
  CONTACT,
  MCP_DOCS,
  PRIVACY,
  TERMS,
  boardPath,
  workspacePath,
} from '../../lib/nav/addresses';

const ConversationLists = lazy(() => import('../../components/conversations/ConversationLists'));
const RecentBoards = lazy(() => import('../../components/frame/RecentBoards'));

const MORE = [
  ['Blog', BLOG],
  ['Connect an agent', MCP_DOCS],
  ['Contact', CONTACT],
  ['Privacy', PRIVACY],
  ['Terms', TERMS],
] as const;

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
    <Page width="5xl">
      <Title>Home - {brand.name}</Title>
      <h1 class="mb-orb-4 text-orb-xl font-semibold text-orb-text">Home</h1>
      <OfflineNote label="You’re offline: this is what was saved on this device" />
      <Show when={me()}>{(profile) => <PasskeyPrompt profile={profile} />}</Show>

      <Show
        when={!noWorkspace()}
        fallback={<CreateWorkspaceCard onCreated={(id) => navigate(workspacePath(id))} />}
      >
        <Show when={boards()} fallback={<Skeleton class="h-20 w-full" />}>
          {(all) => <Workspaces workspaces={all().workspaces()} />}
        </Show>
      </Show>

      <div class="grid gap-x-10 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div class="min-w-0">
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
        </div>
        <aside aria-label="Also here" class="mt-orb-5 min-w-0">
          <Show when={boards()?.workspaces()[0]}>
            {(first) => (
              <LazyPanel name="conversation-lists" route="home">
                <ConversationLists workspaceId={first().id} everywhere />
              </LazyPanel>
            )}
          </Show>
          <LazyPanel name="recent-boards" route="home">
            <RecentBoards />
          </LazyPanel>
          <SectionHead title={`From the ${brand.name} blog`} href={BLOG} />
          <ul>
            <For each={posts.slice(0, 3)}>
              {(post) => (
                <li>
                  <a
                    href={postPath(post.slug)}
                    class="flex min-h-8 items-center rounded-orb-sm px-orb-2 py-orb-1 text-orb-md text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:min-h-11"
                  >
                    {post.title}
                  </a>
                </li>
              )}
            </For>
          </ul>
        </aside>
      </div>

      <nav aria-label={`About ${brand.name}`} class="mt-10 border-t border-orb-line pt-orb-4">
        <ul class="flex flex-wrap gap-x-orb-4 text-orb-sm text-orb-text-2">
          <For each={MORE}>
            {([label, href]) => (
              <li>
                <a
                  href={href}
                  class="inline-flex min-h-8 items-center hover:text-orb-text pointer-coarse:min-h-11"
                >
                  {label}
                </a>
              </li>
            )}
          </For>
        </ul>
      </nav>
    </Page>
  );
}
