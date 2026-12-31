// Extracted from BoardChat (card #137): the chat panel's props contract
// and the engine's snapshot/post-payload shapes. The route (SidePanel)
// threads the board page's live state in; the panel emits intents out
// (L5 rule 1: selectors in, events out).
import type { HoverTarget } from '../../../lib/hover-card';
import type { BoardMessageRow, CardView, CrossCard } from '../../../lib/boards';
import type { Quote } from '../../../lib/quote';
import type { Member, TeamView } from '../../../lib/workspaces';

export type BoardChatProps = {
  boardId: string;
  /** The board's workspace — team chips link to team pages. */
  workspaceId: string;
  members: Member[];
  teams: TeamView[];
  /** This board's cards + cross-board cards — # citations resolve. */
  cards: CardView[];
  crossCards: CrossCard[];
  /** The workspace's boards — the # menu offers cross-board citations
   *  (chips serialize as [name](board:<uuid>) → board backlinks). */
  workspaceBoards?: { id: string; name: string }[];
  /** The workspace's tag vocabulary — # offers tags too. */
  workspaceTags: { id: string; name: string }[];
  boardName: string;
  canEdit: boolean;
  myId: string | null;
  myAvatar: string | null;
  myName: string;
  accessDelegation: boolean;
  isWsAdmin: boolean;
  /** The viewer's workspace role when it can delete others' messages
   *  (0057: owners/admins delete, they no longer edit others'). */
  myWsRole: 'owner' | 'admin' | null;
  /** Team admin of a team with edit access to this board — may delete. */
  myTeamAdmin: { teamId: string; teamName: string } | null;
  /** A mention-grant landed: mirror on the workspace relay. */
  onAccessGranted: (userIds: string[]) => void;
  onTeamAccessGranted: (teamIds: string[]) => void;
  /** The pointer is on something with a card of its own; null closes it. */
  onHover: (target: HoverTarget | null) => void;
  /** # citations open cards (this board) / cross-board cards. */
  onOpenCardRef: (num: number) => void;
  onOpenCrossCard: (cardId: string, anchor?: { commentId?: string; event?: string }) => void;
  /** A deep link (?chat=<message-id>) asks the panel to land on that
   *  exact message — mention backlinks click through to it. */
  anchorMessageId: () => string | null;
};

export type ChatSnapshot = { list: BoardMessageRow[] };

/** A chat post's stored payload (#256): apply-shaped (the same literal
 *  the relay broadcasts) but sent via postBoardMessage — the record's
 *  kind ('board-chat-message') keeps the surfaces honest about that. */
export type ChatPostPayload = {
  kind: 'comment-created';
  tempId: string;
  cardId: string;
  body: string;
  author: string;
  authorId: string | null;
  avatarUrl: string | null;
  createdAt: string;
  clientOp: string;
  countBefore: number;
  /** The message it answers (ADR-0051). */
  quote?: Quote | null;
};
