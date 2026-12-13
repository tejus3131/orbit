// Extracted from CardDrawer (card #137): the drawer's props contract.
// The route threads the board page's live state in; the drawer emits
// intents out (L5 rule 1: selectors in, events out).
import type { BoardOpPayload } from '../../../lib/board-ops';
import { type CardView, type CrossCard, type ListRow } from '../../../lib/boards';
import { type Member, type TeamView } from '../../../lib/workspaces';
import type { CommentBusEvent } from '../comment-bus';

export const CARD_TABS = ['details', 'comments', 'activity'] as const;
export type CardTab = (typeof CARD_TABS)[number];

export type CardDrawerProps = {
  /** The board's lists, and the move out of the card (W6). */
  lists: ListRow[];
  onMove: (cardId: string, listId: string) => void;
  cardId: string;
  /** The board's id — the TOPIC's key. The drawer's slices subscribe to
   *  the board stream by THIS id and filter per-card digests client-side;
   *  keying the topic by the card id would spin a phantom, denied board
   *  topic whose digests never arrive (the poll would mask it at 20s). */
  boardId: string;
  /** The card's client_op — lets the drawer survive the provisional→
   *  durable id swap (a relayed card's temp id differs from its echo). */
  clientOp: string | null;
  cards: CardView[];
  members: Member[];
  /** The board's workspace (tag creation is workspace-scoped). */
  workspaceId: string;
  /** The workspace's existing tag vocabulary (chips + suggestions). */
  workspaceTags: { id: string; name: string }[];
  /** Cross-board card targets for # references. */
  crossCards: CrossCard[];
  /** The workspace's boards — the # menu offers cross-board citations
   *  (chips serialize as [name](board:<uuid>) → board backlinks). */
  workspaceBoards?: { id: string; name: string }[];
  canEdit: boolean;
  /** The board's name — citation chips read "Board #12". */
  boardName: string;
  /** May editors grant board access themselves (the board's setting)? */
  accessDelegation: boolean;
  /** Workspace owners/admins can always grant — the panel adapts. */
  isWsAdmin: boolean;
  /** The viewer's workspace role when it can delete others' comments
   *  (0057: owners/admins delete, they no longer edit others'). */
  myWsRole: 'owner' | 'admin' | null;
  /** Team admin of a team with edit access to this board — may delete. */
  myTeamAdmin: { teamId: string; teamName: string } | null;
  /** A mention-grant landed: mirror it on the workspace relay. */
  onAccessGranted: (userIds: string[]) => void;
  /** A TEAM mention-grant landed: mirror it on the workspace relay. */
  onTeamAccessGranted: (teamIds: string[]) => void;
  myId: string | null;
  myAvatar: string | null;
  /** The workspace's teams — @autocomplete offers them too. */
  teams: TeamView[];
  myName: string;
  onClose: () => void;
  /** Resolve/unresolve the card with this (swap-resolved) id — the time
   *  capsule's hide/unhide (0059); nothing is ever deleted. */
  onResolve: (cardId: string, resolved: boolean) => void;
  /** The card is named by the caller: a save made while the drawer is
   *  closing must not land on whatever the address holds by then. */
  onUpdate: (
    cardId: string,
    patch: {
      title?: string;
      description?: string;
      priority?: string | null;
      tags?: { id: string; name: string }[];
      assignees?: string[];
    },
    clientOp: string | null,
  ) => void;
  /** Board-side half of a post: stats bump + relay under the given id. */
  onPostComment: (
    payload: Extract<BoardOpPayload, { kind: 'comment-created' }>,
    relayOpId: string,
  ) => void;
  /** The insert failed: the board page reverts + relays the failure. */
  onCommentFail: (relayOpId: string) => void;
  /** The board page's relay feed — received ops append here, failures drop. */
  onCommentArrived: (listener: (event: CommentBusEvent) => void) => () => void;
  onOpenCardRef: (num: number) => void;
  /** Detail hover cards: a user id or a card number under the pointer. */
  onHover: (
    target: { kind: 'user' | 'card' | 'tag' | 'team'; id: string; rect: DOMRect } | null,
  ) => void;
  /** The shared panel width helper (resize handle + width style). */
  panelWidth: {
    width: () => number | null;
    dragging: () => boolean;
    startDrag: (event: MouseEvent) => void;
  };
  /** A cross-board reference was clicked — route to that board's card,
   *  optionally landing ON the citing comment / description event (the
   *  board-backlink chip carries the anchor). */
  onOpenCrossCard: (cardId: string, anchor?: { commentId?: string; event?: string }) => void;
  /** A tag chip was clicked — jump to search filtered by it. */
  onOpenTag: (tagId: string) => void;
};
