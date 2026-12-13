// `/home`: what needs me, anywhere (journeys: Home) — Continue, Needs you,
// your cards, recent boards and workspaces, across the account.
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
import { NeedsYou } from '../../components/home/NeedsYou';
import { WorkspaceList } from '../../components/home/WorkspaceList';
import { boardChanges, myCards, type Visit } from '../../lib/activity';
import { getMe, type MeProfile } from '../../lib/auth';
import { brand } from '../../lib/brand';
import { useEntities } from '../../lib/entity-store';
import { boardPath, workspacePath } from '../../lib/nav/addresses';
import { loadPlaces, places } from '../../lib/nav/places';
import { useOffline } from '../../lib/use-offline';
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
  const offline = useOffline();
  const boards = useBoards();
  const cards = createBlockRead(
    () => 'mine',
    () => myCards(),
  );
  onSettled(() => {
    void loadPlaces();
  });

  const last = () => places()[0];
  const entities = useEntities();
  /** Boards used lately, newest first: from this device's trail and the live
   *  board list, so a rename or retire shows at once, offline included. */
  const recent = createMemo(() => {
    const rows = boards()?.engine.view().boards ?? [];
    const at = new Map<string, number>();
    for (const place of places()) {
      if (!at.has(place.boardId)) at.set(place.boardId, place.at);
    }
    return [...at]
      .flatMap(([boardId, when]) => {
        const row = rows.find((board) => board.id === boardId);
        if (!row) return [];
        return [{ boardId, at: when, name: entities.boardById(boardId)?.name ?? row.name }];
      })
      .slice(0, 6);
  });
  const changes = createBlockRead(
    () => JSON.stringify(recent().map(({ boardId, at }) => ({ boardId, at }))),
    (key) => boardChanges(JSON.parse(key) as Visit[]),
  );
  const noWorkspace = () => boards() !== null && boards()!.workspaces().length === 0;

  return (
    <Page>
      <Title>Home - {brand.name}</Title>
      <h1 class="text-2xl font-semibold tracking-tight">Home</h1>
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

      <NeedsYou meId={me()?.id ?? null} />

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
            <For each={recent()} keyed={(board) => board.boardId}>
              {(board) => {
                const count = () => changes.data()?.[board().boardId] ?? 0;
                return (
                  <li>
                    <a href={boardPath(board().boardId)} class={ROW}>
                      <span class="min-w-0 flex-1 truncate">{board().name}</span>
                      <Show when={!offline() && count() > 0}>
                        <span class="shrink-0 text-orb-sm text-orb-text-2 tabular-nums">
                          {count() > 99 ? '99+' : count()} new
                        </span>
                      </Show>
                    </a>
                  </li>
                );
              }}
            </For>
          </ul>
        </Block>
      </Show>

      <WorkspaceList workspaces={boards()?.workspaces() ?? []} />
    </Page>
  );
}
