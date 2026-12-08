// The board surface's rt v2 source (card #289): the generator the board
// engine consumes in the browser (the rt_v2_board flag was removed by
// #296) — the initial snapshot
// via the existing server-function fetch (unchanged), then the board
// topic through the transport module (src/lib/rt/connection.ts, the ONE
// place a browser joins a data topic — A6), whose outcomes are already
// the EXISTING fold's vocabulary. They plan and apply through planFold/
// applyFold into the engine's snapshot, whose merge ingests the EXISTING
// entity store (A5: one fold, one store, no second path).
//
// What stays the engine's contract (A7): the route
// wraps this source in the SAME cachedStream the v1 slice uses — cache
// writes on every yield, the warm cached paint, the board-open mark —
// and the 20 s revision-gated poll, the outbox, the guards and the
// presence relay are the engine's own, unchanged.
//
// Honest degradation, the fold's own rule (the server stream runs the
// same arm): a card-touch fold — an attach whose tag name the board's
// own chips cannot resolve (the full vocabulary rides the workspace
// topic, not this one) — resolves through
// the fold's designed small query, fresh CardViews for exactly the
// touched cards (lib/boards/read.ts's fetchCardViews is its server twin;
// this is its browser twin, riding the RLS-scoped PostgREST reads the
// transport's own D2 notice reads established). Never a guessed chip
// name, never a full re-snapshot for one attach.
//
// Bundle: this module is DYNAMICALLY imported by the seam
// (create-board-rt-source.ts) — so its weight never rides the
// /b/:boardId route chunk (#138's budget); the chunk is fetched on the
// first stream construction.
import { isServer } from '@solidjs/web';

import { type BoardSnapshot, type CardRow, type CardView } from '../../../lib/boards';
import type { BoardSummary, ListRow } from '../../../lib/boards';
import { applyFold, planFold, type FoldEvent } from '../../../lib/board-fold';
import { cancelSignal, type CancelSignal } from '../../../lib/cache';
import { browserClient } from '../../../lib/supabase-client';
import { logDebug } from '../../../lib/logger';
import { isAuthRequired } from '../../../lib/auth-required';
import { createRtTransport } from '../../../lib/rt/connection';
import { recordFold, recordSnapshot } from '../../../lib/rt/metrics';
import type { RtV2BoardDeps } from './create-board-rt-source';

/** Client-side burst debounce — the 80 ms window the fold runs today
 *  (stream.ts's loop; the RFC: latency is not added back). */
const DEBOUNCE_MS = 80;

/** The rotation poll's cadence. Version rotation is rare (an access
 *  removal), the module's notices cover the common case, and the
 *  revision catch-up heals anything a late poll missed — the durable
 *  poll is the truth (A4), not the pace. The engine's own 20 s poll is
 *  separate and unchanged. */
const ROTATE_POLL_MS = 60_000;

/**
 * The board engine's v2 stream source. Same shape the engine's
 * streamSource expects (an async iterable of BoardSnapshot). The
 * out-of-band cancel is the point (#241's rule): a generator parked on a
 * quiet topic cannot process its `return()` — its `finally` (the poll
 * timer, the transport's dispose) cannot run — until its current await
 * settles, and the wake park below never settles on its own. So the
 * iterator's `return()` fires a cancel signal first, breaking the park;
 * the cancellation then unwinds through the finally like any other exit.
 */
export function rtV2BoardSource(
  boardId: string,
  deps: RtV2BoardDeps = {},
): AsyncIterable<BoardSnapshot> {
  const cancelled = cancelSignal();
  const iterator = v2BoardStream(boardId, deps, cancelled);
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => iterator.next(),
      return: async (value?: undefined) => {
        cancelled.fire();
        return iterator.return(value);
      },
      throw: (error?: unknown) => iterator.throw(error),
    }),
  };
}

async function* v2BoardStream(
  boardId: string,
  deps: RtV2BoardDeps,
  cancelled: CancelSignal,
): AsyncGenerator<BoardSnapshot> {
  // Injected by the route controller (L5 import gate, #136): a missing
  // fetch here is a wiring bug, thrown loud — never an implicit import.
  const fetchSnapshot = deps.fetchSnapshot;
  if (!fetchSnapshot) throw new Error('rt v2 board source requires deps.fetchSnapshot');
  // The v2 surface is client-only: the
  // server document render consumes the first value — the plain
  // snapshot — and the browser re-pulls the transport-backed source
  // after hydration. The route's seam takes the same isServer branch,
  // so this is belt and braces, not a second gate.
  if (isServer) {
    recordSnapshot();
    yield await fetchSnapshot(boardId);
    return;
  }

  // The fold's batch: the module's outcomes accumulate here, one fold
  // per 80 ms window no matter how many events land in it.
  const batch: FoldEvent[] = [];
  let pending = false;
  let wake: (() => void) | undefined;
  const onFoldEvents = (events: FoldEvent[]): void => {
    if (events.length === 0) return;
    batch.push(...events);
    pending = true;
    wake?.();
  };

  // The tag vocabulary the attach decode resolves against: the chips the
  // board already shows (v1's stream kept the same map). A tag no card
  // on this board carries yet still degrades to the card-touch read.
  let latest: BoardSnapshot | undefined;
  const tagNameOf = (tagId: string): string | undefined => {
    for (const card of latest?.cards ?? [])
      for (const tag of card.tags) if (tag.id === tagId) return tag.name;
    return undefined;
  };

  const transport = createRtTransport({
    // The route's seam chose this source before it existed: every scope
    // this transport sees is this board's.
    enabled: () => true,
    onFoldEvents,
    tagNameOf,
    // The board topic ships fold entities (list, card, card_tag,
    // card_assignee, card_counter, revision), id-only notices, and the
    // three full-row surface entities (board_message, card_comment,
    // event) — the chat/comment/timeline composite half (card #290).
    // The route wires those rows into the board topic's hub
    // (lib/rt/board-topic.ts); the fold's and store's rows (tag, team,
    // workspace_member, the D2 notice reads) have no consumer on this
    // surface and drop here — the hub ignores them too, nothing folds
    // twice.
    onRows: (rows) => deps.onRows?.(rows),
    // The revision cursor (the 0131 `revision` entity) is the module's
    // gap key: on a gap it asks for EXACTLY ONE catch-up while one is
    // in flight (the module guards). The answer is card #280's replay:
    // the change-log entries past the cursor (the changes_since_board
    // RPC, migration 0135), folded through the SAME fold vocabulary as
    // live events — rows ride the answer, so a 20-change gap is one
    // RPC and one fold, no snapshot fetch. Beyond the RPC's bound or
    // before its replayable window it answers "snapshot" and the replay
    // degrades to the one resnapshot the fold already owns.
    catchUp: async (_scope, sinceRev) => {
      // The pages the composite hub holds may have missed rows across
      // the gap — their next need re-seeds (card #290's drift arm).
      deps.onGap?.();
      onFoldEvents(await replayCatchUp(boardId, sinceRev, deps));
    },
    // A refused join (RLS denied the topic) surfaces in the logs — the
    // snapshot's own `denied` verdict owns the page's 403 face.
    onDenied: (scope) =>
      logDebug('rt-v2', 'board_topic_join_denied', { board: scope.id.slice(0, 8) }),
    // The chip's status source (card #289's follow-up): the v2
    // transport IS the board's wire when this source drives the board —
    // the v1 producer never opens — so its connection state is what the
    // Offline chip reads. The route controller's seam forwards the words
    // into the engine's wireStatus (the same vocabulary the v1
    // liveQuery speaks).
    onStatus: (scope, status) => {
      if (scope.kind === 'board') deps.onWireStatus?.(status);
    },
    ...(deps.client ? { client: deps.client } : {}),
    ...(deps.readVersions ? { readVersions: deps.readVersions } : {}),
    ...(deps.authToken ? { authToken: deps.authToken } : {}),
    ...(deps.burstMs !== undefined ? { burstMs: deps.burstMs } : {}),
  });
  transport.acquire({ kind: 'board', id: boardId });
  const pollTimer = setInterval(() => void transport.poll(), deps.rotatePollMs ?? ROTATE_POLL_MS);

  // One tolerant snapshot: the existing server-function fetch, retried
  // on a slow backoff while offline (a throw must not kill the stream —
  // the v1 producer's contract the offline journeys hold it to). The
  // cached seed the wrapper painted holds the view meanwhile.
  const snapSafe = async (): Promise<BoardSnapshot> => {
    for (;;) {
      try {
        return await fetchSnapshot(boardId);
      } catch (error) {
        // A refused session is no outage: it ends the stream, so the
        // engine can send the visitor to sign-in (#251).
        if (isAuthRequired(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  };

  try {
    // Initial snapshot: the existing server-function fetch (unchanged).
    // The topic is already joined — events landing during the fetch
    // buffer in the batch and fold after the first yield. OFFLINE: the
    // fetch fails — the v1 producer's shape, kept: the stream stays
    // alive and retries on a slow backoff while the transport's own
    // reconnect logic rides the connectivity flip; the cached seed the
    // wrapper painted holds the view meanwhile, and the catch-up (the
    // revision cursor) heals the gap on reconnect. A network throw here
    // would kill the stream (the offline journeys' contract), so it is
    // absorbed; only a refused session propagates.
    recordSnapshot();
    let first: BoardSnapshot | undefined;
    while (first === undefined) first = await snapSafe();
    let current: BoardSnapshot = first;
    latest = current;
    yield current;

    while (true) {
      while (!pending) {
        // The park races the cancel signal: on a quiet topic the wake
        // promise never settles, and a generator suspended at an await
        // cannot run its `finally` until it does — the cancelled branch
        // is the quiet topic's unwind (timer cleared, transport disposed).
        const woken = await Promise.race([
          new Promise<void>((resolve) => {
            wake = resolve;
          }),
          cancelled.promise.then(() => 'cancelled' as const),
        ]);
        if (woken === 'cancelled') return;
      }
      pending = false;
      // One fold per burst: hold the fold's window open while events
      // keep arriving, then fold everything the window collected.
      await new Promise((resolve) => setTimeout(resolve, deps.burstMs ?? DEBOUNCE_MS));
      if (pending) continue;
      const events = batch.splice(0, batch.length);
      if (events.length === 0) continue;
      const startedAt = Date.now();
      const plan = planFold(events);
      if (plan.resync) {
        // Visibility-shaping changes (access notices, the module's
        // coalesced access re-read) and the revision-gap catch-up: one
        // full local re-snapshot, counted — the honesty meter. Offline,
        // the fetch waits (the loop above) — the stream stays alive.
        recordSnapshot();
        current = await snapSafe();
      } else {
        const next: BoardSnapshot = {
          ...current,
          lists: current.lists.slice(),
          cards: current.cards.slice(),
        };
        // The fold's one small query per burst: fresh views for exactly
        // the touched cards (the attach's chip name rides the view). A
        // failed view fetch degrades to the resnapshot arm — the next
        // yield is the truth either way, never a guessed name.
        let views: CardView[] = [];
        if (plan.cardTouches.size > 0) {
          try {
            views = await (deps.fetchViews ?? browserCardViews)(boardId, plan.cardTouches);
          } catch {
            recordSnapshot();
            current = await snapSafe();
            recordFold(Date.now() - startedAt);
            latest = current;
            yield current;
            continue;
          }
        }
        if (applyFold(next, plan, views)) {
          // The fold asked for the full truth itself (defensive — its
          // resync arm is the branch above today).
          recordSnapshot();
          current = await snapSafe();
        } else {
          current = next;
        }
      }
      recordFold(Date.now() - startedAt);
      latest = current;
      yield current;
    }
  } finally {
    clearInterval(pollTimer);
    transport.dispose();
  }
}

// ── the catch-up replay (card #280) ────────────────────────────────────
// The changes_since_board RPC's answer (migration 0135): change-log
// entries past the revision cursor, each with the changed row AS IT IS
// NOW. "Snapshot" means the gap is beyond the bound or before the
// replayable window — the replay degrades to the fold's own resync arm.

type ReplayChange = {
  change_id: number;
  rev: number;
  entity: string;
  id: string;
  op: 'insert' | 'update' | 'delete';
  kind: string;
  row: Record<string, unknown> | null;
};

export type ReplayResult =
  | { mode: 'changes'; head_rev: number; changes: ReplayChange[] }
  | { mode: 'snapshot'; head_rev: number | null };

/** The replay answer → the fold's events. Rows ride the answer, so no
 *  per-row fetch here; the last entry per id wins (current rows), a
 *  NULL row IS the removal signal (the row was deleted or became
 *  RLS-invisible during the gap), and the head closes the cursor — the
 *  fold keeps the max revision, so it never moves backwards. */
export function replayToFoldEvents(result: ReplayResult): FoldEvent[] {
  if (result.mode !== 'changes') return [{ kind: 'resync' }];
  const events: FoldEvent[] = [];
  for (const change of result.changes) {
    const row = change.row;
    switch (change.entity) {
      case 'list':
        if (change.op === 'delete' || !row) events.push({ kind: 'list-delete', id: change.id });
        else events.push({ kind: 'list-upsert', row: row as unknown as ListRow });
        break;
      case 'card':
        // A join-shaped change (tags, assignees) needs fresh views for
        // the joins the base row doesn't carry — the fold's one small
        // query, not a snapshot.
        if (!row) events.push({ kind: 'card-delete', id: change.id });
        else if (change.kind === 'tags' || change.kind === 'assignees')
          events.push({ kind: 'card-touch', id: change.id });
        else events.push({ kind: 'card-row', row: row as unknown as CardRow });
        break;
      case 'board':
        events.push(
          row
            ? { kind: 'board-row', row: row as unknown as BoardSummary }
            : { kind: 'resync', trigger: 'board-delete' },
        );
        break;
      case 'comment':
      case 'message': {
        // Comment/chat rows are the D4 log's own entities; the board
        // fold knows them through the card they touched (the counter
        // rides the view fetch).
        const cardId = row && typeof row.card_id === 'string' ? row.card_id : null;
        if (cardId) events.push({ kind: 'card-touch', id: cardId });
        break;
      }
      default:
        break; // event rows and anything unknown: nothing to fold
    }
  }
  if (result.head_rev >= 0) events.push({ kind: 'revision', value: result.head_rev });
  return events;
}

/** The catch-up: one RPC, replayed through the fold — or, on any
 *  failure or snapshot answer, the fold's own resync arm. Never a
 *  throw: a failed catch-up must not kill the stream (the v1
 *  producer's contract this source keeps). */
async function replayCatchUp(
  boardId: string,
  sinceRev: number,
  deps: RtV2BoardDeps,
): Promise<FoldEvent[]> {
  try {
    const result = deps.changesSince
      ? await deps.changesSince(boardId, sinceRev)
      : await rpcChangesSinceBoard(boardId, sinceRev);
    return replayToFoldEvents(result);
  } catch {
    logDebug('rt-v2', 'changes_since_board_failed', { board: boardId.slice(0, 8) });
    return [{ kind: 'resync' }];
  }
}

async function rpcChangesSinceBoard(boardId: string, sinceRev: number): Promise<ReplayResult> {
  const client = browserClient();
  if (!client) return { mode: 'snapshot', head_rev: null };
  const { data, error } = await client.rpc('changes_since_board', {
    p_board_id: boardId,
    p_since_rev: sinceRev,
  });
  if (error) throw new Error(error.message);
  return data as ReplayResult;
}

/** Fresh CardViews for exactly the touched cards — the browser twin of
 *  lib/boards/read.ts's fetchCardViews (the fold's one small query per
 *  burst). Same columns, same mapping, same throw-on-error posture; the
 *  browser client's reads are RLS-scoped like the transport's own D2
 *  notice reads. Lives here, not in lib/boards: read.ts's module graph
 *  is server-side (the request client), and this is a client-only arm. */
async function browserCardViews(boardId: string, cardIds: Set<string>): Promise<CardView[]> {
  const client = browserClient();
  if (!client || cardIds.size === 0) return [];
  const ids = [...cardIds];
  const [cardsRes, assigneesRes] = await Promise.all([
    client
      .from('cards')
      .select('*, card_tags(tag_id, tags(id, name)), card_counters(comment_count, last_comment_at)')
      .eq('board_id', boardId)
      .in('id', ids),
    client.from('card_assignees').select('card_id, team_id').in('card_id', ids),
  ]);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  if (assigneesRes.error) throw new Error(assigneesRes.error.message);
  const assigneeMap = new Map<string, string[]>();
  for (const row of (assigneesRes.data ?? []) as { card_id: string; team_id: string }[]) {
    const list = assigneeMap.get(row.card_id) ?? [];
    list.push(row.team_id);
    assigneeMap.set(row.card_id, list);
  }
  return (
    (cardsRes.data ?? []) as unknown as (CardRow & {
      card_tags?: { tag_id: string; tags: { id: string; name: string } | null }[];
      card_counters?:
        | { comment_count: number; last_comment_at: string | null }
        | { comment_count: number; last_comment_at: string | null }[]
        | null;
    })[]
  ).map((card) => {
    const counter = Array.isArray(card.card_counters) ? card.card_counters[0] : card.card_counters;
    const { card_tags: links, card_counters: _counter, ...row } = card;
    return {
      ...row,
      comment_count: Number(counter?.comment_count ?? 0),
      last_comment_at: counter?.last_comment_at ?? null,
      assignees: assigneeMap.get(card.id) ?? [],
      tags: (links ?? [])
        .map((link) => link.tags)
        .filter((tag): tag is { id: string; name: string } => tag !== null)
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}
