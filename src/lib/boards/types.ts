// Shared row and view types for the boards module: the row aliases the
// domain files share, and the snapshot contract the live stream yields.
import type { Database } from '../../types/database.generated';

export type BoardSummary = Database['public']['Tables']['boards']['Row'];
export type ListRow = Database['public']['Tables']['lists']['Row'];
export type CardRow = Database['public']['Tables']['cards']['Row'];

/** A card row plus the derived stats the UI shows (unseen badges). */
/** A tag chip: a stable, workspace-scoped row (cards reference it by id). */
export type TagView = { id: string; name: string };

export type CardView = CardRow & {
  comment_count: number;
  last_comment_at: string | null;
  /** Profiles assigned to this card (user ids — resolve against members). */
  assignees: string[];
  /** Tags linked to this card (stable rows — same name, same id). */
  tags: TagView[];
};

/** One consistent view of a board — the unit the live stream yields. */
export type BoardSnapshot = {
  board: BoardSummary;
  lists: ListRow[];
  cards: CardView[];
  /** Latest activity id — monotonic per board, bumped by every mutation. */
  revision: number;
  /** This viewer's effective access (edit / view / null when none). */
  myAccess: 'edit' | 'view' | null;
  /** True when the caller has NO access at all (the row is invisible). */
  denied: boolean;
};
