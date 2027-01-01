// Boards used lately on this device, newest first, with how much changed in
// each since.
import { For, Show, createMemo, onSettled } from 'solid-js';

import { boardChanges, type Visit } from '../../lib/activity';
import { boardPath } from '../../lib/nav/addresses';
import { loadPlaces, places } from '../../lib/nav/places';
import { useOffline } from '../../lib/use-offline';
import { createBlockRead } from '../home/Block';
import { useBoards } from './boards-context';
import { NavItem } from './NavItem';
import { SectionHead } from './SectionHead';

const MOST = 6;

export default function RecentBoards() {
  const boards = useBoards();
  const offline = useOffline();
  onSettled(() => {
    void loadPlaces();
  });
  const recent = createMemo(() => {
    const sync = boards();
    const all = (sync?.workspaces() ?? []).flatMap((one) => sync!.boardsOf(one.id));
    const at = new Map<string, number>();
    for (const place of places()) if (!at.has(place.boardId)) at.set(place.boardId, place.at);
    return [...at]
      .flatMap(([id, when]) => {
        // By the live list, so a new name or a retired board shows at once.
        const board = all.find((one) => one.id === id);
        return board ? [{ board, at: when }] : [];
      })
      .slice(0, MOST);
  });
  const changes = createBlockRead(
    () => JSON.stringify(recent().map(({ board, at }) => ({ boardId: board.id, at }))),
    (key) => boardChanges(JSON.parse(key) as Visit[]),
  );
  const count = (id: string) => (offline() ? 0 : (changes.data()?.[id] ?? 0));
  return (
    <Show when={recent().length > 0}>
      <SectionHead title="Recent boards" />
      <ul aria-label="Recent boards">
        <For each={recent()} keyed={({ board }) => board.id}>
          {(row) => (
            <NavItem
              href={boardPath(row().board.id, row().board.workspace_id)}
              icon="kanban"
              label={row().board.name}
            >
              <Show when={count(row().board.id) > 0}>
                <span class="shrink-0 text-orb-xs text-orb-text-3 tabular-nums">
                  {count(row().board.id) > 99 ? '99+' : count(row().board.id)} new
                </span>
              </Show>
            </NavItem>
          )}
        </For>
      </ul>
    </Show>
  );
}
