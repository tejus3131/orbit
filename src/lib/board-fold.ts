// The board fold — Phase 2b of docs/architecture/performance.md.
//
// Realtime events used to trigger a full 6-query re-snapshot of the
// board, per viewer, per change (the snapshot storm). The fold instead
// keeps the per-connection snapshot in memory and applies each debounced
// batch of change events directly: no database work on the hot path,
// echoes land in the debounce window instead of after a re-query.
//
// This module is PURE — it plans a batch and folds it into a snapshot
// draft; the fetching of fresh CardViews for touched cards (their join
// rows — tags, assignees, comment stats — ride the view, not the event
// payload) lives in the stream. Kept pure so every ordering edge here is
// unit-tested, not discovered in production.
//
// The fold's WIRE CONTRACT (#243): the stream re-yields the folded
// draft on a connection whose serializer keeps one refs table for its
// whole life, re-serving the first-walk clone for any object identity
// it has already walked. The fold therefore never mutates a previously
// yielded object in place — changed content lands under a NEW identity
// (a touched card becomes a new card object; a renamed chip a new chip
// in a new tags array), while untouched objects keep theirs: a
// content-equal ref is both correct and the wire's cheapest payload.
//
// Convergence (the four safety nets): resync events fold to a full
// re-snapshot; the stream periodically re-syncs (see the rt v2 board source); the
// client engine's durable poll re-fetches every 20s regardless; and every
// reconnect starts from a fresh full snapshot.
import type {
  BoardSummary,
  BoardSnapshot,
  CardEventRow,
  CardRow,
  CardView,
  ListRow,
} from './boards';

/** One realtime event, narrowed to what the fold needs. The stream's
 *  channel handlers translate the v2 envelopes (lib/rt/envelope.ts) into these. */
export type TagRow = { id: string; name: string; description?: string | null };

export type FoldEvent =
  /** boards UPDATE — the flat row is complete, apply directly. */
  | { kind: 'board-row'; row: BoardSummary }
  /** lists INSERT/UPDATE — flat rows are complete, apply directly. */
  | { kind: 'list-upsert'; row: ListRow }
  /** lists DELETE — by old id. The row is gone and the cards went with
   *  it (the cascade): the fold drops both. */
  | { kind: 'list-delete'; id: string }
  /** A list DELETED while its row stays (card #268): the column leaves
   *  the board but its resolved cards remain — they are openable from
   *  wherever resolved cards are shown. The realtime UPDATE itself is
   *  RLS-invisible (the new row no longer passes the lists SELECT
   *  policy), so the signal rides the 'list.deleted' events row the op
   *  logs — and the stream's lists handler defensively maps a deleted
   *  row to this same kind. */
  | { kind: 'list-hide'; id: string }
  /** cards INSERT/UPDATE, or a card-side row change (tags, assignees,
   *  comment stats): the card needs a fresh CardView fetch. */
  | { kind: 'card-touch'; id: string }
  /** cards INSERT/UPDATE with the FULL new row in the payload (the rt v2
   *  spike's typed envelope, card #133 — `{entity:'card', row}`): the
   *  base row applies directly, no fetch. Join columns the row payload
   *  doesn't carry (tags, assignees, comment stats) are preserved from
   *  the view's current entry — their own events fold them. */
  | { kind: 'card-row'; row: CardRow }
  /** cards DELETE — by old id. */
  | { kind: 'card-delete'; id: string }
  /** tags INSERT/UPDATE (workspace-scoped; tags are never deleted — the
   *  0067 trigger): the vocabulary row itself. A rename folds into the
   *  cards' embedded chips in memory — no re-snapshot (ADR-3: the old
   *  `resync` on any tags change is gone). */
  | { kind: 'tag-upsert'; row: TagRow }
  /** card_tags INSERT — the join row ships in the event (ADR-3), the tag
   *  name resolved by the stream (the fold stays pure — it never
   *  fetches; an unresolvable attach degrades to card-touch upstream). */
  | { kind: 'card-tag-attach'; cardId: string; tag: { id: string; name: string } }
  /** card_tags DELETE — the tag leaves the card. */
  | { kind: 'card-tag-detach'; cardId: string; tagId: string }
  /** card_assignees INSERT/DELETE — join rows folded directly (assignees
   *  are user ids; nothing to resolve). */
  | { kind: 'card-assignee-set'; cardId: string; teamId: string; assigned: boolean }
  /** card_counters INSERT/UPDATE (ADR-7): the trigger's row IS the event —
   *  the unseen badge folds in O(1), no card fetch, no aggregation. */
  | {
      kind: 'card-counter';
      cardId: string;
      commentCount: number;
      lastCommentAt: string | null;
    }
  /** board_revisions UPDATE — the exact server cursor (migration 0032). */
  | { kind: 'revision'; value: number }
  /** A visibility-shaping change (board_access, board_team_access, team
   *  members, the tag vocabulary, a deleted board): only a full
   *  re-snapshot is correct. The trigger rides along for the
   *  sync_resync telemetry — the taxonomy's answer to "why did the
   *  canonical test resync". */
  | { kind: 'resync'; trigger?: 'access' | 'board-delete' | 'vocabulary' };

/** A debounced burst, planned: what the fold does with it. */
export type FoldPlan = {
  boardRow: BoardSummary | null;
  listUpserts: ListRow[];
  listDeletes: Set<string>;
  /** Deleted-but-kept lists (#268): hidden from the board, cards stay. */
  listHides: Set<string>;
  /** Cards needing a fresh CardView (fetch, then fold). */
  cardTouches: Set<string>;
  /** Cards whose full row shipped in the payload (the rt v2 envelope) —
   *  applied directly, joins preserved, no fetch. */
  cardRows: Map<string, CardRow>;
  cardDeletes: Set<string>;
  /** The vocabulary rows the burst carried, id → last event wins. */
  tagUpserts: Map<string, TagRow>;
  /** Join rows, card → tag id → last op wins (name undefined on detach). */
  cardTagOps: Map<string, Map<string, { name?: string; attached: boolean }>>;
  /** Assignee join rows, card → user id → last op wins. */
  assigneeOps: Map<string, Map<string, boolean>>;
  /** Counter rows, card → the trigger's freshest values. */
  cardCounters: Map<string, { commentCount: number; lastCommentAt: string | null }>;
  /** The exact server revision when ≥ 0; -1 = no revision event arrived. */
  revision: number;
  /** True when only a full re-snapshot answers the burst. */
  resync: boolean;
  /** The first resync trigger in the burst (the telemetry property). */
  resyncTrigger?: 'access' | 'board-delete' | 'vocabulary';
};

/** Plan a batch: dedupe touches against deletes, keep the max revision.
 *  Order within the batch does not matter — upserts key by id, deletes
 *  win over touches. */
export function planFold(events: FoldEvent[]): FoldPlan {
  const plan: FoldPlan = {
    boardRow: null,
    listUpserts: [],
    listDeletes: new Set(),
    listHides: new Set(),
    cardTouches: new Set(),
    cardRows: new Map(),
    cardDeletes: new Set(),
    tagUpserts: new Map(),
    cardTagOps: new Map(),
    assigneeOps: new Map(),
    cardCounters: new Map(),
    revision: -1,
    resync: false,
  };
  for (const event of events) {
    switch (event.kind) {
      case 'board-row':
        plan.boardRow = event.row;
        break;
      case 'list-upsert':
        plan.listUpserts.push(event.row);
        break;
      case 'list-delete':
        plan.listDeletes.add(event.id);
        break;
      case 'list-hide':
        plan.listHides.add(event.id);
        break;
      case 'card-touch':
        plan.cardTouches.add(event.id);
        break;
      case 'card-row':
        plan.cardRows.set(event.row.id, event.row);
        break;
      case 'card-delete':
        plan.cardDeletes.add(event.id);
        break;
      case 'tag-upsert':
        plan.tagUpserts.set(event.row.id, event.row);
        break;
      case 'card-tag-attach': {
        const ops = plan.cardTagOps.get(event.cardId) ?? new Map();
        plan.cardTagOps.set(event.cardId, ops);
        ops.set(event.tag.id, { name: event.tag.name, attached: true });
        break;
      }
      case 'card-tag-detach': {
        const ops = plan.cardTagOps.get(event.cardId) ?? new Map();
        plan.cardTagOps.set(event.cardId, ops);
        ops.set(event.tagId, { attached: false });
        break;
      }
      case 'card-assignee-set': {
        const ops = plan.assigneeOps.get(event.cardId) ?? new Map();
        plan.assigneeOps.set(event.cardId, ops);
        ops.set(event.teamId, event.assigned);
        break;
      }
      case 'card-counter':
        plan.cardCounters.set(event.cardId, {
          commentCount: event.commentCount,
          lastCommentAt: event.lastCommentAt,
        });
        break;
      case 'revision':
        plan.revision = Math.max(plan.revision, event.value);
        break;
      case 'resync':
        plan.resync = true;
        if (event.trigger) plan.resyncTrigger ??= event.trigger;
        break;
    }
  }
  // A card deleted in the same burst as its change: the delete wins —
  // nothing is fetched, folded or kept for it.
  for (const id of plan.cardDeletes) {
    plan.cardTouches.delete(id);
    plan.cardRows.delete(id);
  }
  return plan;
}

/** The cards' sort order: the board's list order, then position — the
 *  same order mergeBoardSnapshot keeps the view in. */
function sortCards(draft: BoardSnapshot): void {
  const listIndex = new Map(draft.lists.map((list, index) => [list.id, index]));
  draft.cards.sort(
    (a, b) =>
      (listIndex.get(a.list_id) ?? 0) - (listIndex.get(b.list_id) ?? 0) || a.position - b.position,
  );
}

/**
 * Fold a plan into the snapshot draft, in place, together with the fresh
 * CardViews fetched for the plan's touches. Returns true when the caller
 * must full-resync (a visibility-shaping event came in — the draft is
 * left untouched in that case).
 *
 * `views` legitimately misses touched ids (an event for another board's
 * card on the unfiltered card-side channels, or a card created and deleted
 * within the same debounce window): those are skipped — the periodic
 * re-sync and the client's durable poll bound any drift from missed
 * events.
 */
export function applyFold(draft: BoardSnapshot, plan: FoldPlan, views: CardView[]): boolean {
  if (plan.resync) return true;

  if (plan.boardRow) {
    // Content-stable like the engine's merge: an unchanged board row
    // keeps its identity; a changed one lands as a copy.
    if (JSON.stringify(draft.board) !== JSON.stringify(plan.boardRow)) {
      draft.board = { ...plan.boardRow };
    }
  }

  if (plan.listDeletes.size > 0 || plan.listHides.size > 0 || plan.listUpserts.length > 0) {
    const byId = new Map(
      draft.lists
        .filter((list) => !plan.listDeletes.has(list.id) && !plan.listHides.has(list.id))
        .map((list) => [list.id, list]),
    );
    // Upserts first, hides after: a list created and deleted inside one
    // burst ends hidden, not resurrected by its own upsert.
    for (const row of plan.listUpserts) byId.set(row.id, row);
    for (const id of plan.listHides) byId.delete(id);
    draft.lists = [...byId.values()].sort((a, b) => a.position - b.position);
  }

  // A deleted list takes its cards with it (the cascade's card-delete
  // events may or may not ride the same burst — either way they're gone).
  // A HIDDEN list (#268) is the opposite: its resolved cards stay — they
  // were the reason the delete was allowed at all.
  if (plan.listDeletes.size > 0) {
    draft.cards = draft.cards.filter((card) => !plan.listDeletes.has(card.list_id));
  }

  // Full rows from the payload (the rt v2 envelope): applied BEFORE the
  // join rows below, so a card created in this burst exists by the time
  // its attach/assignee/counter events fold onto it. Join columns the
  // row payload doesn't carry keep the view's current values (a NEW card
  // starts with empty joins — its join rows are their own events, in
  // this or a later burst). New identity per the #243 wire contract: the
  // row lands as a fresh object, unchanged cards keep theirs.
  if (plan.cardRows.size > 0) {
    const byId = new Map(draft.cards.map((card) => [card.id, card]));
    const folded = new Map<string, CardView>();
    for (const rawRow of plan.cardRows.values()) {
      // A payload key explicitly set to undefined (never real JSON, but a
      // defensive decode boundary) must not clobber the preserved join.
      const row = Object.fromEntries(
        Object.entries(rawRow).filter(([, value]) => value !== undefined),
      ) as CardRow;
      const existing = byId.get(row.id);
      folded.set(
        row.id,
        existing
          ? { ...existing, ...row }
          : { ...row, tags: [], assignees: [], comment_count: 0, last_comment_at: null },
      );
    }
    draft.cards = draft.cards
      .map((card) => folded.get(card.id) ?? card)
      .concat([...folded.values()].filter((card) => !byId.has(card.id)));
  }

  // Join rows fold in O(1) per op, no fetch (ADR-3). Applied BEFORE the
  // card-views block: a fetched view is the fresher truth for its card
  // and overwrites whatever the events predicted. Events for cards this
  // board doesn't hold (the unfiltered card-side channels hear other
  // boards too) skip — the periodic re-sync bounds drift.
  //
  // #243 — THE WIRE CONTRACT: the live wire serializes every yield of a
  // connection through ONE refs table, re-serving the first-walk clone
  // for any object identity it has already walked. A card mutated in
  // place therefore never repaints on a viewer who is only watching —
  // while the fresh top-level revision still arrives, so the client
  // treats the stale card as newer (a refetch paints the change, the
  // next push reverts it). A card any join row or counter touched lands
  // as a NEW object; its unchanged nested pieces (tags the burst didn't
  // touch, the assignees under a counter write) keep their identities —
  // content-equal refs are both correct and the wire's cheapest
  // payload. Untouched cards keep theirs entirely.
  if (plan.cardTagOps.size > 0 || plan.assigneeOps.size > 0 || plan.cardCounters.size > 0) {
    const byId = new Map(draft.cards.map((card) => [card.id, card]));
    const touched = new Map<string, CardView>();
    const touch = (cardId: string): CardView | undefined => {
      const existing = touched.get(cardId);
      if (existing) return existing;
      const card = byId.get(cardId);
      if (!card) return undefined;
      const next = { ...card };
      touched.set(cardId, next);
      byId.set(cardId, next);
      return next;
    };
    for (const [cardId, tagOps] of plan.cardTagOps) {
      const card = touch(cardId);
      if (!card) continue;
      for (const [tagId, op] of tagOps) {
        const without = card.tags.filter((tag) => tag.id !== tagId);
        card.tags = op.attached
          ? [...without, { id: tagId, name: op.name ?? '' }].sort((a, b) =>
              a.name.localeCompare(b.name),
            )
          : without;
      }
    }
    for (const [cardId, teamOps] of plan.assigneeOps) {
      const card = touch(cardId);
      if (!card) continue;
      for (const [teamId, assigned] of teamOps) {
        const without = card.assignees.filter((id) => id !== teamId);
        card.assignees = assigned ? [...without, teamId] : without;
      }
    }
    for (const [cardId, counter] of plan.cardCounters) {
      const card = touch(cardId);
      if (!card) continue;
      card.comment_count = counter.commentCount;
      card.last_comment_at = counter.lastCommentAt;
    }
    if (touched.size > 0) {
      draft.cards = draft.cards.map((card) => touched.get(card.id) ?? card);
    }
  }

  if (plan.cardDeletes.size > 0 || views.length > 0) {
    const cards = draft.cards.filter((card) => !plan.cardDeletes.has(card.id));
    const byId = new Map(cards.map((card) => [card.id, card]));
    for (const view of views) byId.set(view.id, view);
    draft.cards = [...byId.values()];
  }

  // The vocabulary rows: rewrite the embedded chip names — a rename is
  // memory work only, the burst costs zero queries (ADR-3). Chips stay
  // name-sorted; a rename can reorder them. The wire contract above
  // (#243) applies to renames too: a renamed chip is a NEW chip in a
  // NEW tags array on a NEW card object — an in-place `tag.name = …`
  // would never repaint on a pure viewer's board. Cards that carry no
  // renamed chip keep their identities.
  if (plan.tagUpserts.size > 0) {
    for (let index = 0; index < draft.cards.length; index++) {
      const card = draft.cards[index]!;
      let renamed = false;
      const tags = card.tags.map((tag) => {
        const upsert = plan.tagUpserts.get(tag.id);
        if (!upsert || tag.name === upsert.name) return tag;
        renamed = true;
        return { ...tag, name: upsert.name };
      });
      if (!renamed) continue;
      tags.sort((a, b) => a.name.localeCompare(b.name));
      draft.cards[index] = { ...card, tags };
    }
  }

  if (
    plan.listDeletes.size > 0 ||
    plan.listUpserts.length > 0 ||
    plan.cardDeletes.size > 0 ||
    plan.cardRows.size > 0 ||
    views.length > 0
  ) {
    sortCards(draft);
  }

  if (plan.revision >= 0 && plan.revision !== draft.revision) {
    draft.revision = plan.revision;
  }
  return false;
}

/**
 * Fold a burst of arrived event rows into a card's timeline page (pure;
 * the card-events stream's hot path — ADR-3: rows ship, no re-query).
 * The log is append-only with a monotonic bigint id, so an in-order
 * burst extends the page; an empty burst or anything out of order (a
 * missed event, a replayed delivery) means the caller re-fetches — null.
 * The page stays bounded at 100 (the trail's window).
 */
export function foldTimelineBurst(
  page: CardEventRow[],
  arrived: CardEventRow[],
): CardEventRow[] | null {
  if (arrived.length === 0) return null;
  const lastId = page.at(-1)?.id ?? 0;
  if (!arrived.every((row) => row.id > lastId)) return null;
  return [...page, ...arrived].slice(-100);
}
