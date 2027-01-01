// What a message can point to: the people, teams, tags, boards and cards of the
// workspace. From the device first, so names stand offline too.
import { createEffect, createSignal } from 'solid-js';

import { getCrossBoardCards, type CrossCard } from '../../lib/boards';
import { cacheGet, cachePut } from '../../lib/cache';
import { useEntities } from '../../lib/entity-store';
import { getWorkspaceDetail, type TeamView, type WorkspaceDetail } from '../../lib/workspaces';
import { useOffline } from '../../lib/use-offline';
import { useBoards } from '../frame/boards-context';

export function createWorkspaceWords(workspaceId: () => string | null) {
  const entities = useEntities();
  const boards = useBoards();
  const offline = useOffline();
  const [cards, setCards] = createSignal<CrossCard[]>([]);
  createEffect(
    () => [workspaceId(), offline()] as const,
    ([id]) => {
      if (!id) return;
      let here = true;
      const take = (detail: WorkspaceDetail | null) => {
        if (here && detail) entities.ingestWorkspaceDetail(detail);
      };
      const key = `cards-to-name:${id}`;
      void (async () => {
        if (entities.membersOfWorkspace(id).length === 0)
          take(await cacheGet<WorkspaceDetail>(`ws-detail:${id}`));
        take(await Promise.resolve(getWorkspaceDetail(id)));
      })().catch(() => {});
      void cacheGet<CrossCard[]>(key)
        .then((saved) => {
          if (here && saved) setCards(saved);
          return getCrossBoardCards(id);
        })
        .then((found) => {
          cachePut(key, found);
          if (here) setCards(found);
        })
        .catch(() => {});
      return () => {
        here = false;
      };
    },
  );
  const id = () => workspaceId() ?? '';
  return {
    members: () => entities.membersOfWorkspace(id()),
    teams: (): TeamView[] =>
      entities
        .teamsOfWorkspace(id())
        .map((team) => ({ ...team, members: entities.teamMembersOf(team.id) })),
    tags: () => entities.tagsOfWorkspace(id()),
    boards: () =>
      (boards()?.allBoards() ?? [])
        .filter((board) => board.workspace_id === id())
        .map(({ id: board, name }) => ({ id: board, name })),
    cards,
  };
}
