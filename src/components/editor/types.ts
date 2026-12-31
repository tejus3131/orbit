import type { JSX } from '@solidjs/web';

import type { CardView, CrossCard } from '../../lib/boards';
import type { Member, TeamView } from '../../lib/workspaces';

export type TextBoxProps = {
  /** Markdown, in and out. */
  value: string;
  onInput: (value: string) => void;
  members: Member[];
  /** Teams appear in the @ menu too (mentioning one notifies every member). */
  teams: TeamView[];
  cards: CardView[];
  /** The workspace's tags, until the entity store has them (`workspaceId`). */
  workspaceTags?: { id: string; name: string }[];
  workspaceId?: string;
  /** Every card the viewer can see across boards (# offers these too). */
  crossCards: CrossCard[];
  workspaceBoards?: { id: string; name: string }[];
  /** The board these cards live on: chips read "Board › Card". */
  boardName?: string;
  /** The board itself, which the # menu offers as well. */
  board?: { id: string; name: string };
  placeholder?: string;
  /** What a screen reader calls the box. The placeholder when left out. */
  label?: string;
  rows?: number;
  class?: string;
  /** Enter sends (chat, comments). Elsewhere it starts a new paragraph. */
  sendOnEnter?: boolean;
  onSend?: () => void;
  /** Take the caret (at the end) when the box appears. */
  autofocus?: boolean;
  /** Send, or Save and Cancel: at the right, below the text. */
  actions?: JSX.Element;
};
