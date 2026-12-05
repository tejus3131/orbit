// The board surface's rt v2 source (card #289): the generator the board
// engine consumes when the rt_v2_board flag is on — the initial snapshot
// via the existing server-function fetch (unchanged), then the board
// topic through the transport module (src/lib/rt/connection.ts, the ONE
// place a browser joins a data topic — A6), whose outcomes are already
// the EXISTING fold's vocabulary. They plan and apply through planFold/
// applyFold into the engine's snapshot, whose merge ingests the EXISTING
// entity store (A5: one fold, one store, no second path).
//
// What stays the engine's contract on both flag states (A7): the route
// wraps this source in the SAME cachedStream the v1 slice uses — cache
// writes on every yield, the warm cached paint, the board-open mark —
// and the 20 s revision-gated poll, the outbox, the guards and the
// presence relay are the engine's own, unchanged.
//
// Honest degradation, the fold's own rule (the server stream runs the
// same arm): a card-touch fold — an attach whose tag name the module
// could not resolve (it decodes without a tag-vocabulary seam; the
// vocabulary rides the workspace topic, not this one) — resolves through
// the fold's designed small query, fresh CardViews for exactly the
// touched cards (lib/boards/read.ts's fetchCardViews is its server twin;
// this is its browser twin, riding the RLS-scoped PostgREST reads the
// transport's own D2 notice reads established). Never a guessed chip
// name, never a full re-snapshot for one attach.
import { isServer } from '@solidjs/web';

import { type BoardSnapshot, type CardRow, type CardView } from '../../../lib/boards';
import { applyFold, planFold, type FoldEvent } from '../../../lib/board-fold';
import { browserClient } from '../../../lib/supabase-client';
import { logDebug } from '../../../lib/logger';
import { createRtTransport, type RtClientLike } from '../../../lib/rt/connection';
import { rtBoardSource } from '../../../lib/rt/source';
import { recordFold, recordSnapshot } from '../../../lib/rt/metrics';
import type { BoardTopicSnapshot } from '../../../lib/boards/stream';
import { cachedStream } from '../../../lib/cache';

/** Client-side burst debounce — the 80 ms window the fold runs today
 *  (stream.ts's loop; the RFC: latency is not added back). */
const DEBOUNCE_MS = 80;

/** The rotation poll's cadence. Version rotation is rare (an access
 *  removal), the module's notices cover the common case, and the
 *  revision catch-up heals anything a late poll missed — the durable
 *  poll is the truth (A4), not the pace. The engine's own 20 s poll is
 *  separate and unchanged. */
const ROTATE_POLL_MS = 60_000;

/** The source's test seams (production: omitted — the transport module
 *  defaults to the shared browser client, the snapshot rides the
 *  existing server function, the view fetch rides the browser twin). */
export type RtV2BoardDeps = {
  client?: RtClientLike;
  readVersions?: (keys: string[]) => Promise<Map<string, number>>;
  authToken?: () => Promise<string | null>;
  burstMs?: number;
  rotatePollMs?: number;
  /** The initial/resync snapshot fetch — injected by the route
   *  controller (which already imports the server function; this
   *  module must not, per the L5 import gate, card #136). */
  fetchSnapshot?: (boardId: string) => Promise<BoardSnapshot>;
  fetchViews?: (boardId: string, cardIds: Set<string>) => Promise<CardView[]>;
};

/**
 * The route's seam (card #289): which source the board engine pulls.
 * Flag off (`v2: false`) → the existing cached boardStream slice,
 * byte-identical to today; the spike (?rt=1, a separate measurement
 * flag) keeps its arm. Flag on → the SAME cachedStream contract —
 * cache writes on every yield, the warm cached paint, the board-open
 * mark — around the v2 transport source.
 */
export function boardSurfaceSource(
  boardId: string,
  boardLive: (id: string) => AsyncIterable<BoardTopicSnapshot>,
  choice: { v2: boolean; spike: boolean },
  deps: RtV2BoardDeps = {},
): AsyncIterable<BoardSnapshot> {
  if (choice.v2)
    return cachedStream(
      `board:${boardId}`,
      () => rtV2BoardSource(boardId, deps),
      'board-revalidate',
      'board-open',
    );
  if (choice.spike) return rtBoardSource(boardId);
  return cachedStream(
    `board:${boardId}`,
    () => boardLive(boardId),
    'board-revalidate',
    'board-open',
  );
}

/**
 * The board engine's v2 stream source. Same shape the engine's
 * streamSource expects (an async iterable of BoardSnapshot; a plain
 * iterable — the engine treats a missing cancel as pre-#241 behavior,
 * and the route-leave unwind runs through the transport's dispose in
 * the finally below).
 */
function rtV2BoardSource(boardId: string, deps: RtV2BoardDeps = {}): AsyncIterable<BoardSnapshot> {
  return v2BoardStream(boardId, deps);
}

async function* v2BoardStream(boardId: string, deps: RtV2BoardDeps): AsyncGenerator<BoardSnapshot> {
  // Injected by the route controller (L5 import gate, #136): a missing
  // fetch here is a wiring bug, thrown loud — never an implicit import.
  const fetchSnapshot = deps.fetchSnapshot;
  if (!fetchSnapshot) throw new Error('rt v2 board source requires deps.fetchSnapshot');
  // The v2 surface is client-only (the spike's gate rule, kept): the
  // server document render consumes the first value — the plain
  // snapshot — and the browser re-pulls the transport-backed source
  // after hydration. The route's seam reads the flag with the same
  // isServer branch, so this is belt and braces, not a second gate.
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

  const transport = createRtTransport({
    // The flag was decided before this source existed (the route's
    // seam): every scope this transport sees is a flag-on scope.
    enabled: () => true,
    onFoldEvents,
    // The board topic ships fold entities (list, card, card_tag,
    // card_assignee, card_counter, revision) and id-only notices — no
    // workspace-side rows (those ride the workspace topic, their own
    // surfaces' cards). The module's notice reads also land here; the
    // board notice's row already folded as board-row, the access
    // re-read as an access resync — the row itself has no writer on
    // this surface and dropping it folds nothing twice.
    onRows: () => {},
    // The revision cursor (the 0131 `revision` entity) is the module's
    // gap key: on a gap it asks for EXACTLY ONE catch-up while one is
    // in flight (the module guards). The answer is one resnapshot via
    // the existing snapshot path — the same arm the fold's resync
    // takes, no second refetch mechanism.
    catchUp: () => {
      onFoldEvents([{ kind: 'resync' }]);
    },
    // A refused join (RLS denied the topic) surfaces in the logs — the
    // snapshot's own `denied` verdict owns the page's 403 face.
    onDenied: (scope) =>
      logDebug('rt-v2', 'board_topic_join_denied', { board: scope.id.slice(0, 8) }),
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
      } catch {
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
    // revision cursor) heals the gap on reconnect. A throw here would
    // kill the stream the v1 path keeps alive (the offline journeys'
    // contract), so the failure is absorbed, never propagated.
    recordSnapshot();
    let first: BoardSnapshot | undefined;
    while (first === undefined) first = await snapSafe();
    let current: BoardSnapshot = first;
    yield current;

    while (true) {
      while (!pending) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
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
      yield current;
    }
  } finally {
    clearInterval(pollTimer);
    transport.dispose();
  }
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
    client.from('card_assignees').select('card_id, user_id').in('card_id', ids),
  ]);
  if (cardsRes.error) throw new Error(cardsRes.error.message);
  if (assigneesRes.error) throw new Error(assigneesRes.error.message);
  const assigneeMap = new Map<string, string[]>();
  for (const row of (assigneesRes.data ?? []) as { card_id: string; user_id: string }[]) {
    const list = assigneeMap.get(row.card_id) ?? [];
    list.push(row.user_id);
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
