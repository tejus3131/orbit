// `/home`: where Orbit opens (ADR-0060). Your workspaces, then what needs you
// and your cards across all of them; beside that, messages and boards you used
// lately; then the blog. This page has no left pane.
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
import { FOCUS } from '../../components/ui/styles';
import { NeedsYou } from '../../components/home/NeedsYou';
import { CardRow } from '../../components/members/CardRow';
import { myCards } from '../../lib/activity';
import { getMe, type MeProfile } from '../../lib/auth';
import { art, brand } from '../../lib/brand';
import { BLOG, postPath, posts } from '../../lib/blog';
import {
  CONTACT,
  MCP_DOCS,
  PRIVACY,
  TERMS,
  boardPath,
  workspacePath,
} from '../../lib/nav/addresses';

const Messages = lazy(() => import('../../components/home/Messages'));
const RecentBoards = lazy(() => import('../../components/home/RecentBoards'));

const MORE = [
  ['What’s new', `${brand.social[0]}/releases`],
  ['Blog', BLOG],
  ['Docs', MCP_DOCS],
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
    <Page foot={<Foot />}>
      <Title>Home - {brand.name}</Title>
      <h1 class="mb-orb-4 text-orb-xl font-semibold text-orb-text">Home</h1>
      <OfflineNote label="You’re offline: this is what was saved on this device" />
      <div class="mb-orb-4 empty:hidden">
        <Show when={me()}>{(profile) => <PasskeyPrompt profile={profile} />}</Show>
      </div>

      <Show
        when={!noWorkspace()}
        fallback={<CreateWorkspaceCard onCreated={(id) => navigate(workspacePath(id))} />}
      >
        <Show when={boards()} fallback={<Skeleton class="h-20 w-full" />}>
          {(all) => <Workspaces workspaces={all().workspaces()} />}
        </Show>
      </Show>

      <div class="grid gap-x-orb-4 lg:grid-cols-3">
        <div class="min-w-0 lg:col-span-2">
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
        <div class="min-w-0">
          <Show when={boards()?.workspaces().length}>
            <LazyPanel name="messages" route="home">
              <Messages workspaces={boards()!.workspaces()} />
            </LazyPanel>
          </Show>
          <LazyPanel name="recent-boards" route="home">
            <RecentBoards />
          </LazyPanel>
        </div>
      </div>

      <Block title="From the blog">
        <ul class="grid gap-orb-4 md:grid-cols-3">
          <For each={posts.slice(0, 3)}>
            {(post) => (
              <li>
                <a
                  href={postPath(post.slug)}
                  class={`block h-full rounded-orb-md border border-orb-line bg-orb-surface p-orb-4 hover:border-orb-line-2 ${FOCUS}`}
                >
                  <span class="block text-orb-md font-medium text-orb-text">{post.title}</span>
                  <span class="mt-orb-1 line-clamp-2 text-orb-sm text-orb-text-2">
                    {post.description}
                  </span>
                </a>
              </li>
            )}
          </For>
        </ul>
      </Block>
    </Page>
  );
}

function Foot() {
  return (
    <footer class="flex flex-col gap-orb-4 border-t border-orb-line pt-orb-5 text-orb-sm text-orb-text-2 md:flex-row md:items-center md:justify-between">
      <p class="flex items-center gap-orb-2">
        <img
          src={art('/icons/icon-192.png')}
          alt=""
          width="20"
          height="20"
          loading="lazy"
          class="size-5 shrink-0"
        />
        <span>
          <span class="font-semibold text-orb-text">{brand.name}</span>
          <span class="text-orb-text-3"> · {brand.tagline}</span>
        </span>
      </p>
      <nav aria-label={`About ${brand.name}`}>
        <ul class="grid grid-cols-3 gap-x-orb-4 md:flex">
          <For each={MORE}>
            {([label, href]) => (
              <li>
                <a
                  href={href}
                  class={`inline-flex min-h-8 items-center rounded-orb-sm hover:text-orb-text pointer-coarse:min-h-11 ${FOCUS}`}
                >
                  {label}
                </a>
              </li>
            )}
          </For>
        </ul>
      </nav>
    </footer>
  );
}
