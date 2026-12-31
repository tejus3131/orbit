// The rt v2 board topic's COMPOSITE half (card #290): in the browser
// the board chat, the card comments and the card timeline consume
// the board topic through THIS hub instead of the boardStream composite
// — the transport (src/lib/rt/connection.ts) decodes each envelope, the
// board source (board-rt-v2-source.ts) forwards the row outcomes here
// (the ONE transport per board page, card #289's seam), and this hub
// keeps the pages those surfaces render and yields the composite shape
// lib/board-slices.ts consumes (the slices are untouched: they read
// .chat, .commentPages[cardId] and .newEvents off whatever topic they
// are handed).
//
// One fold, one store (A5): a chat/comment/event row lands in exactly
// one place — the page here — and a one-row change patches that page in
// memory. No refetch: a full-row envelope IS the row. The two shapes
// the broadcast cannot carry resolve as ADR-0030 designed:
//   * the author face (the payload table sends user_id, never a name) —
//     resolved from the workspace roster the route registered
//     (setRtV2AuthorResolver ← the entity store's memberById), with ONE
//     RLS-scoped profiles read per unknown author as the fallback;
//   * a delete — the tombstone columns never ride the wire (0133 ships
//     op:'delete' with no row), so one targeted read brings the trail
//     back; a row the read cannot see (a hard cascade delete) leaves
//     the page.
//
// Drift: a revision gap (the transport's catch-up, wired through the
// source's onGap) invalidates the pages here — the next need re-seeds
// through the existing server reads, the same convergence the v1
// producer's full re-snapshot gave every wake.
//
// Offline: the chat seed retries on a slow loop instead of ending the
// generator — the v1 producer's stay-alive contract (#251); the cached
// page the cachedStream painted holds the view meanwhile (#149).
//
// The arm helper (rt/topic-arm.ts) dynamically imports this hub, so the
// route chunk's weight is unchanged; the server render keeps the v1
// slice arm.
import type { CancelSignal } from '../cache';
import type { TopicComposite } from '../board-slices';
import type { BoardMessageRow } from '../boards';
import type { CardEventRow } from '../boards/events';
import type { CommentRow } from '../boards/comments';
import { getBoardChatSnapshot } from '../boards';
import { getCardComments } from '../boards/comments';
import { chatSeq } from '../boards/chat';
import type { Quote } from '../quote';
import type { RtClientLike, RtRowEvent } from './connection';
import { browserClient } from '../supabase-client';

/** The author face a row renders with — the roster's member row read
 *  down to the two fields a chat/comment bubble shows. */
export type RtV2AuthorFace = { display_name: string | null; avatar_url: string | null };

type RtV2TopicDeps = {
  /** The transport's client seam (tests inject; production defaults to
   *  the shared browserClient() for the targeted reads). */
  client?: RtClientLike;
  /** The chat page seed — the existing server read (tests inject). */
  fetchChat?: (boardId: string) => Promise<BoardMessageRow[]>;
  /** A card's comment page seed — the existing server read. */
  fetchComments?: (cardId: string) => Promise<CommentRow[]>;
  /** The offline seed-retry cadence (tests speed it up). */
  retryMs?: number;
};

/** The member-face resolver, registered by the board route from the L2
 *  entity store's roster (create-board-sync). Absent or missing member:
 *  the targeted profiles read answers. */
let authorResolver: ((userId: string) => RtV2AuthorFace | undefined) | null = null;

export function setRtV2AuthorResolver(
  resolve: (userId: string) => RtV2AuthorFace | undefined,
): void {
  authorResolver = resolve;
}

// ── the row → render-row mapping ───────────────────────────────────────

type TopicEventRow = {
  id?: string | number;
  kind?: string | null;
  detail?: Record<string, unknown> | null;
  actor_id?: string | null;
  created_at?: string | null;
  agent?: boolean | null;
  connection_name?: string | null;
  card_id?: string | null;
};

type TopicChatRow = {
  id?: string | number;
  card_id?: string | null;
  user_id?: string | null;
  body?: string | null;
  seq?: number | null;
  client_op?: string | null;
  edited_at?: string | null;
  created_at?: string | null;
  agent?: boolean | null;
  connection_name?: string | null;
  /** public.message_quote: the answered message, on an answer only. */
  quote?: {
    id: string;
    user_id: string | null;
    agent: boolean;
    body: string;
    deleted: boolean;
  } | null;
};

/** Unknown authors resolve once per user through the ONE targeted,
 *  RLS-scoped profiles read (the ADR's fallback arm) — the answer is
 *  cached, feeds every later row, and the topic that triggered it
 *  repaints the rows already in its pages (the bubbles gain the name
 *  without a refetch). RLS may refuse (the author shares no workspace
 *  with the viewer): the row keeps the chat's plain 'Someone'. Reads
 *  dedupe in flight and cache the miss — a member the roster never
 *  resolves costs exactly one query. */
const authorFaces = new Map<string, RtV2AuthorFace | null>();
const authorReads = new Map<string, Promise<void>>();

const authorOf = (
  userId: string | null | undefined,
  client: RtClientLike | null,
  /** Fires once when THIS caller's read lands — the repaint hook. */
  onResolved?: () => void,
): RtV2AuthorFace => {
  if (!userId) return { display_name: null, avatar_url: null };
  const roster = authorResolver?.(userId);
  if (roster) return roster;
  const known = authorFaces.get(userId);
  if (known) return known;
  if (!authorReads.has(userId) && client) {
    authorReads.set(
      userId,
      (async () => {
        try {
          const { data } = await client
            .from('accounts')
            .select('display_name, avatar_url')
            .eq('id', userId)
            .maybeSingle();
          authorFaces.set(userId, (data as RtV2AuthorFace | null) ?? null);
        } catch {
          authorFaces.set(userId, null); // the plain fallback stands
        }
        authorReads.delete(userId);
        onResolved?.();
      })(),
    );
  }
  return { display_name: null, avatar_url: null };
};

/** A tombstone's targeted read: the trail columns the wire never
 *  carries (0133 excludes them from every broadcast), keyed by row id.
 *  Names resolve at render time from the roster (tombstoneLine), so the
 *  read needs the stamps only. */
const TOMBSTONE_COLUMNS =
  'id, deleted_at, deleted_as, deleted_as_team_id, deleter:teams!messages_deleted_by_fkey(account_id)';

// ── the per-board topic ────────────────────────────────────────────────

const CHAT_PAGE_MAX = 100; // getBoardChatSnapshot's live window
const COMMENTS_PAGE_MAX = 30; // getCardComments' live window
const EVENTS_BUFFER_MAX = 200; // the buffer's bound (the cold page is 100)
const COMMENT_PAGES_MAX = 24; // open drawers' cards; LRU by last touch

export type RtV2BoardTopic = {
  readonly boardId: string;
  /** The board source's dispatch: every transport row event lands here.
   *  Entities these pages do not render (the fold's rows, the D2 notice
   *  reads) are ignored — their consumers are the fold and the store. */
  onRows: (rows: RtRowEvent[]) => void;
  /** The revision gap's arm (the source's onGap): the pages may have
   *  missed events — drop them; the next need re-seeds. */
  invalidate: () => void;
  /** The composite the slices consume. Each subscription keeps its own
   *  event cursor (newEvents is delivery-scoped per subscriber, the v1
   *  burst's shape) and sees every chat/comment page change. */
  composite: (signal: CancelSignal) => AsyncIterable<TopicComposite>;
};

export function createRtV2BoardTopic(boardId: string, deps: RtV2TopicDeps = {}): RtV2BoardTopic {
  const client = deps.client ?? (browserClient() as RtClientLike | null);
  const fetchChat = deps.fetchChat ?? ((id: string) => getBoardChatSnapshot(id));
  const fetchComments = deps.fetchComments ?? ((id: string) => getCardComments(id));
  const retryMs = deps.retryMs ?? 2_000;

  // ── state ──────────────────────────────────────────────────────────
  let chatPage: BoardMessageRow[] | null = null;
  let chatVersion = 0;
  const commentPages = new Map<string, CommentRow[]>(); // LRU: last touch order
  let commentVersion = 0;
  /** Rows that arrived while their card's page was still seeding —
   *  folded in after the seed, minus any delete that raced the window. */
  const pendingComments = new Map<string, Array<{ del?: boolean; row: TopicChatRow }>>();
  /** The timeline's append-only buffer — full event rows with the
   *  card_id the board-scoped channel rides along (ADR-4: INSERT is the
   *  whole story, the bigint identity orders). */
  let events: Array<CardEventRow & { card_id: string | null }> = [];

  const waiters = new Set<() => void>();
  const wake = (): void => {
    for (const waiter of [...waiters]) waiter();
  };
  /** The composite's park: a change wake, the owner's cancel, or the
   *  PARK bound — whichever first (#241's park rule). The bound is the
   *  lost-wakeup guard: a mutation landing between a yield and the next
   *  park registration (the consumer chain is mid-merge when the wake
   *  fires — CI's loaded fabric widened that window to ~10 s of stuck
   *  paint) must still repaint within PARK_MS. The re-check is a version
   *  compare — nothing yields, renders or pulls when nothing changed. */
  const PARK_MS = 500;
  const park = (signal: CancelSignal, ms?: number): Promise<'wake' | 'cancelled'> =>
    new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiter = () => {
        if (timer !== undefined) clearTimeout(timer);
        resolve('wake');
      };
      waiters.add(waiter);
      timer = setTimeout(waiter, ms ?? PARK_MS);
      void signal.promise.then(() => {
        waiters.delete(waiter);
        if (timer !== undefined) clearTimeout(timer);
        resolve('cancelled');
      });
    });

  /** The targeted read's shared arm: RLS-scoped, maybe-single, null on
   *  any failure (the row is gone or invisible — the page drops it /
   *  keeps the stamps it has; the durable reads bound the drift). */
  const readRow = async (
    table: string,
    columns: string,
    id: string,
  ): Promise<Record<string, unknown> | null> => {
    if (!client) return null;
    try {
      const { data } = await client.from(table).select(columns).eq('id', id).maybeSingle();
      return (data as Record<string, unknown> | null) ?? null;
    } catch {
      return null;
    }
  };

  const tombstoneRow = (
    existing: BoardMessageRow | CommentRow,
    read: Record<string, unknown>,
  ): BoardMessageRow | CommentRow => ({
    ...existing,
    body: '',
    deleted_at: (read.deleted_at as string | null) ?? new Date().toISOString(),
    deleted_by: (read.deleter as { account_id: string | null } | null)?.account_id ?? null,
    deleted_as: (read.deleted_as as BoardMessageRow['deleted_as']) ?? null,
    deleted_as_team_id: (read.deleted_as_team_id as string | null) ?? null,
  });

  const sortRows = <T extends { seq?: number | null; created_at: string }>(rows: T[]): T[] =>
    [...rows].sort(
      (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
    );

  /** The author face for a row: roster first, the warm cache next, and
   *  a ONE-per-user profiles read as the fallback — whose answer
   *  repaints every row of that user already in the pages (the bubbles
   *  gain the name without a refetch). */
  const faceOf = (userId: string | null | undefined) => {
    const f = authorOf(userId, client, () => {
      if (userId && repaintAuthor(userId)) wake();
    });
    return { author: f.display_name ?? 'Someone', avatar_url: f.avatar_url ?? null };
  };

  const withFace = <T extends CommentRow>(
    row: T,
    userId: string,
    face: { author: string; avatar_url: string | null },
  ): T => {
    const theirs = row.author_id === userId && !row.deleted_at;
    const quoted = row.quote?.author_id === userId;
    if (!theirs && !quoted) return row;
    return {
      ...row,
      ...(theirs ? face : {}),
      ...(quoted ? { quote: { ...row.quote!, author: face.author } } : {}),
    };
  };

  /** Patch every held row of one user with the now-known face. True
   *  when something changed (the caller wakes the composite). */
  const repaintAuthor = (userId: string): boolean => {
    const f = authorOf(userId, client);
    const face = { author: f.display_name ?? 'Someone', avatar_url: f.avatar_url ?? null };
    let touched = false;
    if (chatPage) {
      let chatTouched = false;
      const next = chatPage.map((row) => {
        const named = withFace(row, userId, face);
        if (named !== row) chatTouched = true;
        return named;
      });
      if (chatTouched) {
        chatPage = next;
        chatVersion += 1;
        touched = true;
      }
    }
    for (const [cardId, page] of commentPages) {
      let pageTouched = false;
      const next = page.map((row) => {
        const named = withFace(row, userId, face);
        if (named !== row) pageTouched = true;
        return named;
      });
      if (pageTouched) {
        commentPages.set(cardId, next);
        touched = true;
      }
    }
    if (touched) commentVersion += 1;
    return touched;
  };

  /** Board messages and card comments are rows of one shape. */
  const mapRow = (row: TopicChatRow): BoardMessageRow & CommentRow => ({
    id: String(row.id),
    body: String(row.body ?? ''),
    author_id: row.user_id ?? null,
    ...faceOf(row.user_id),
    created_at: String(row.created_at ?? ''),
    seq: row.seq ?? null,
    client_op: row.client_op ?? null,
    agent: Boolean(row.agent),
    connection_name: row.connection_name ?? null,
    edited_at: row.edited_at ?? null,
    deleted_at: null,
    deleted_by: null,
    deleted_as: null,
    deleted_as_team_id: null,
    ...(row.quote
      ? {
          quote: {
            id: row.quote.id,
            author: faceOf(row.quote.user_id).author,
            author_id: row.quote.user_id,
            agent: row.quote.agent,
            body: row.quote.body,
            deleted: row.quote.deleted,
          },
        }
      : {}),
  });

  // ── chat page maintenance ──────────────────────────────────────────
  const upsertChat = (row: BoardMessageRow): void => {
    if (!chatPage) return; // pre-seed rows are inside the snapshot the seed brings
    const index = chatPage.findIndex((entry) => entry.id === row.id);
    const next =
      index === -1 ? [...chatPage, row] : chatPage.map((entry, i) => (i === index ? row : entry));
    chatPage = sortRows(next).slice(-CHAT_PAGE_MAX);
    chatVersion += 1;
  };

  /** The chat page seed — retries while offline (the v1 producer's
   *  stay-alive contract); rows arriving meanwhile bump the version, so
   *  the composite re-emits as soon as the seed lands. */
  const ensureChat = async (signal: CancelSignal): Promise<BoardMessageRow[]> => {
    while (chatPage === null) {
      try {
        chatPage = await fetchChat(boardId);
        chatVersion += 1;
        wake();
      } catch {
        if ((await park(signal, retryMs)) === 'cancelled') return [];
      }
    }
    return chatPage;
  };

  // ── comment page maintenance ───────────────────────────────────────
  const touchPage = (cardId: string): void => {
    // LRU by last touch: the map's insertion order IS the recency order.
    const page = commentPages.get(cardId);
    if (page !== undefined) {
      commentPages.delete(cardId);
      commentPages.set(cardId, page);
    }
    while (commentPages.size > COMMENT_PAGES_MAX) {
      const oldest = commentPages.keys().next().value;
      if (oldest === undefined) break;
      commentPages.delete(oldest);
    }
  };

  const upsertComment = (cardId: string, row: CommentRow): void => {
    const page = commentPages.get(cardId);
    if (!page) return; // no page, no fold target — the seed builds the truth
    const index = page.findIndex((entry) => entry.id === row.id);
    const next =
      index === -1 ? [...page, row] : page.map((entry, i) => (i === index ? row : entry));
    commentPages.set(cardId, sortRows(next).slice(-COMMENTS_PAGE_MAX));
    touchPage(cardId);
    commentVersion += 1;
  };

  /** A card's comment page seed — best effort (a failed seed retries on
   *  the card's next event; the slice's own cold fetch bounds the wait). */
  const ensureCommentPage = async (cardId: string): Promise<void> => {
    if (commentPages.has(cardId)) return;
    try {
      const page = await fetchComments(cardId);
      if (!commentPages.has(cardId) && page.length > 0) {
        commentPages.set(cardId, page);
        touchPage(cardId);
        commentVersion += 1;
        wake();
      }
    } catch {
      // best effort — the next event for the card retries
    }
  };

  /** A message was edited or deleted: the answers to it show that. True when
   *  one of them is on this device. */
  const patchQuotes = (id: string, change: Pick<Quote, 'body' | 'deleted'>): boolean => {
    let touched = false;
    const patch = <T extends CommentRow>(page: T[]): T[] =>
      page.some((row) => row.quote?.id === id)
        ? ((touched = true),
          page.map((row) =>
            row.quote?.id === id ? { ...row, quote: { ...row.quote, ...change } } : row,
          ))
        : page;
    if (chatPage) chatPage = patch(chatPage);
    for (const [cardId, page] of commentPages) commentPages.set(cardId, patch(page));
    if (touched) {
      chatVersion += 1;
      commentVersion += 1;
    }
    return touched;
  };

  // ── the dispatch (the source's onRows) ─────────────────────────────
  const onRows = (rows: RtRowEvent[]): void => {
    let changed = false;
    for (const event of rows) {
      const row = event.row as TopicChatRow | null;
      if (event.entity === 'board_message' || event.entity === 'card_comment') {
        const gone = event.op === 'delete';
        if (gone || row?.edited_at)
          changed =
            patchQuotes(String(event.id), {
              body: gone ? '' : String(row?.body ?? '').slice(0, 400),
              deleted: gone,
            }) || changed;
      }
      if (event.entity === 'board_message') {
        if (event.op === 'delete') {
          const existing = chatPage?.find((entry) => entry.id === event.id);
          if (existing && chatPage) {
            // Drop NOW (a deleted message never keeps its body on
            // screen), then patch the trail back when the tombstone
            // read lands; a read that cannot see the row (a hard
            // cascade delete) leaves it gone.
            chatPage = chatPage.filter((entry) => entry.id !== event.id);
            chatVersion += 1;
            changed = true;
            void readRow('messages', TOMBSTONE_COLUMNS, event.id).then((read) => {
              if (!read) return;
              upsertChat(tombstoneRow(existing, read) as BoardMessageRow);
              wake();
            });
          }
        } else if (row?.id != null) {
          upsertChat(mapRow(row));
          changed = true;
        }
      } else if (event.entity === 'card_comment') {
        const cardId = row?.card_id ?? null;
        if (event.op === 'delete') {
          // The card id is unknowable from an id-only delete — scan the
          // pages the device holds (bounded: pages exist only for cards
          // with comment traffic, capped at COMMENT_PAGES_MAX) and the
          // seed-pending rows (a delete racing its page's seed must not
          // resurrect through the seed's fold-in).
          for (const [card, page] of [...commentPages]) {
            const existing = page.find((entry) => entry.id === event.id);
            if (!existing) continue;
            commentPages.set(
              card,
              page.filter((entry) => entry.id !== event.id),
            );
            touchPage(card);
            commentVersion += 1;
            changed = true;
            void readRow('messages', TOMBSTONE_COLUMNS, event.id).then((read) => {
              if (!read) return;
              upsertComment(card, tombstoneRow(existing, read) as CommentRow);
              wake();
            });
          }
          for (const queue of pendingComments.values()) {
            const kept = queue.filter((entry) => entry.del || String(entry.row?.id) !== event.id);
            if (kept.length !== queue.length) {
              queue.splice(0, queue.length, ...kept);
              changed = true;
            }
          }
        } else if (row?.id != null && cardId) {
          if (!commentPages.has(cardId)) {
            // No page yet: seed it once (the slice's own cold fetch
            // converges anyway); the row queues and folds in after the
            // seed, skipping any delete that raced the window.
            const queue = pendingComments.get(cardId) ?? [];
            queue.push({ row });
            pendingComments.set(cardId, queue);
            void ensureCommentPage(cardId).then(() => {
              const q = pendingComments.get(cardId);
              pendingComments.delete(cardId);
              if (q) {
                for (const entry of q) {
                  if (!entry.row) continue;
                  upsertComment(cardId, mapRow(entry.row));
                }
                changed = true;
              }
              wake();
            });
          } else {
            upsertComment(cardId, mapRow(row));
            changed = true;
          }
        }
      } else if (event.entity === 'event' && row?.id != null) {
        const eventRow = row as TopicEventRow;
        events.push({
          id: Number(eventRow.id),
          kind: String(eventRow.kind ?? ''),
          detail: (eventRow.detail as Record<string, unknown>) ?? {},
          actor_id: (eventRow.actor_id as string | null) ?? null,
          created_at: String(eventRow.created_at ?? ''),
          agent: Boolean(eventRow.agent),
          connection_name: eventRow.connection_name ?? null,
          card_id: (eventRow.card_id as string | null) ?? null,
        });
        if (events.length > EVENTS_BUFFER_MAX) events = events.slice(-EVENTS_BUFFER_MAX);
        changed = true;
      }
    }
    if (changed) wake();
  };

  const invalidate = (): void => {
    chatPage = null;
    commentPages.clear();
    pendingComments.clear();
    events = [];
    chatVersion += 1;
    commentVersion += 1;
    wake();
  };

  // ── the composite generator ────────────────────────────────────────
  const composite = (signal: CancelSignal): AsyncIterable<TopicComposite> => {
    const iterator = (async function* () {
      // Per-subscriber cursors: the pages are shared state re-emitted on
      // change (the v1 composite's full re-delivery), the event drain is
      // delivery-scoped (newEvents is burst-scoped in v1 — the slice
      // keeps its own accumulated page).
      let seenChat = -1;
      let seenComments = -1;
      let eventCursor = 0;
      while (true) {
        const chat = await ensureChat(signal);
        if (chatVersion !== seenChat || commentVersion !== seenComments) {
          seenChat = chatVersion;
          seenComments = commentVersion;
          yield {
            chat,
            commentPages: Object.fromEntries(commentPages),
            newEvents: [],
          };
          continue;
        }
        const fresh = events.filter((entry) => entry.id > eventCursor);
        if (fresh.length > 0) {
          eventCursor = fresh[fresh.length - 1]!.id;
          yield { chat, commentPages: Object.fromEntries(commentPages), newEvents: fresh };
          continue;
        }
        if ((await park(signal)) === 'cancelled') return;
      }
    })();
    return iterator;
  };

  return { boardId, onRows, invalidate, composite };
}

// ── the per-board registry ─────────────────────────────────────────────
// One board page lives at a time; the topics are keyed by board id and
// retired with the route (create-board-sync's cleanup), so a session
// holds pages only for the board it is on.

const topics = new Map<string, RtV2BoardTopic>();

/** The board's v2 topic — created on first touch (the route's row
 *  wiring or a consumer's composite), shared by every surface of the
 *  page. Test-only deps ride through to the factory. */
export function rtV2TopicFor(boardId: string, deps?: RtV2TopicDeps): RtV2BoardTopic {
  let topic = topics.get(boardId);
  if (!topic) {
    topic = createRtV2BoardTopic(boardId, deps);
    topics.set(boardId, topic);
  }
  return topic;
}

/** The board route's leave/switch: drop the cached pages (a param
 *  change reuses the route component — the previous board's pages must
 *  not leak into the next board's first paint). */
export function retireRtV2Topics(keep?: ReadonlySet<string>): void {
  for (const id of [...topics.keys()]) {
    if (!keep?.has(id)) topics.delete(id);
  }
}
