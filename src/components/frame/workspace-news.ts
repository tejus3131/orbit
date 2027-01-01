// Whether something in a workspace asks for you: a conversation, or a
// notification about one of its boards.
import { calls, conversations } from '../../lib/conversations/store';
import { inboxRows } from '../../lib/inbox-rows';
import { isRowSeen } from '../../lib/inbox-seen';
import { isChatRow } from '../../lib/notification-place';
import { useBoards } from './boards-context';

export function useWorkspaceNews(): (workspaceId: string) => boolean {
  const boards = useBoards();
  return (workspaceId) => {
    if ((conversations() ?? []).some((one) => one.workspace_id === workspaceId && calls(one)))
      return true;
    const mine = new Set((boards()?.boardsOf(workspaceId) ?? []).map((board) => board.id));
    return inboxRows().some(
      (row) => row.board_id && mine.has(row.board_id) && !isRowSeen(row) && !isChatRow(row),
    );
  };
}
