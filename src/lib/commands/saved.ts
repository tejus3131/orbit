// The palette's reads: what this device has saved, so it answers at once and
// offline, then the current copy when there is one.
import type { BoardSnapshot, CardView } from '../boards/types';
import { cacheGet } from '../cache';
import { getWorkspaceDetail } from '../workspaces/queries';
import type { WorkspaceDetail } from '../workspaces/types';

/** People, teams and tags: the saved copy first, then the current one. */
export async function readDirectory(
  workspaceId: string,
  show: (detail: WorkspaceDetail) => void,
): Promise<void> {
  const saved = await cacheGet<WorkspaceDetail>(`ws-detail:${workspaceId}`);
  if (saved) show(saved);
  try {
    const fresh = await getWorkspaceDetail(workspaceId);
    if (fresh) show(fresh);
  } catch {
    // the saved copy, if any, stands
  }
}

export type SavedBoardCard = CardView & { board_name: string };

/** The cards of every board saved on this device. */
export async function readSavedCards(
  boards: readonly { id: string; name: string }[],
): Promise<SavedBoardCard[]> {
  const snapshots = await Promise.all(
    boards.map(async (board) => {
      const saved = await cacheGet<BoardSnapshot>(`board:${board.id}`);
      return (saved?.cards ?? []).map((card) => ({
        ...card,
        board_id: board.id,
        board_name: board.name,
      }));
    }),
  );
  return snapshots.flat();
}
