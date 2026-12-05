// The rt v2 SPIKE's board source (card #133): the client-side generator
// the board engine consumes when the ?rt=1 flag is on — one board topic
// + one workspace topic per viewer (the RFC's data-plane target), typed
// broadcast envelopes decoded and folded IN THE BROWSER, instead of the
// server producer's snapshot re-yield for the board slice.
//
// Honest scope notes (the spike's acceptance depends on them):
//  * The initial snapshot still comes from the server read (the RFC keeps
//    server functions for initial load) — getBoardSnapshot, then the
//    topics take over.
//  * The RFC's envelope nesting for realtime.send() is UNVERIFIED; the
//    decoder is strict + tolerant-of-one-nesting and every failure counts
//    as a decode miss on the usage page. That number IS a spike result.
//  * The boardStream producer still runs for the composite surfaces
//    (drawer timeline/comment pages consume it via boardLive) — the
//    connection-count row must be read as "v2 channels on top of the
//    composite producer", not the final 4→1. Full producer retirement is
//    RFC cards 5/9, deliberately not this spike.
//  * A card-touch fold (an unresolvable tag attach) has no browser-side
//    card fetch — it degrades to a local full re-snapshot and counts as
//    a snapshot. Rare by the same argument the server stream makes.
import type { RealtimeChannel } from '@supabase/supabase-js';

import { applyFold, planFold, type FoldEvent } from '../board-fold';
import type { BoardSnapshot } from '../boards/types';
import { getBoardSnapshot } from '../boards/read';
import { browserClient, realtimeAuthToken } from '../supabase-client';
import { decodeRtEnvelope, envelopeBytes, envelopeToFoldEvents, type TagNameOf } from './envelope';
import {
  recordDecodeMiss,
  recordEvent,
  recordFold,
  recordJoin,
  recordSnapshot,
  sampleJoinMs,
  spikeLastCardEventAt,
} from './metrics';

/** Client-side burst debounce — the 80 ms window the server producer
 *  runs today, moved to the browser (the RFC: latency is not added back;
 *  this is the same window, one hop closer). */
const DEBOUNCE_MS = 80;

/** The board's v2 topic names (RFC § Proposal; versioned topics are the
 *  revocation card's work, not the spike's). */
export const boardTopic = (boardId: string): string => `board:${boardId}`;
export const workspaceTopic = (workspaceId: string): string => `workspace:${workspaceId}`;

/**
 * The v2 board source. Same shape the engine's streamSource expects (an
 * async iterable of BoardSnapshot; a plain iterable — the engine treats
 * a missing cancel as pre-#241 behavior). Server-side this generator is
 * never constructed: the flag gate returns false before the wiring
 * reaches it.
 */
export function rtBoardSource(boardId: string): AsyncIterable<BoardSnapshot> {
  return rtBoardStream(boardId);
}

async function* rtBoardStream(boardId: string): AsyncGenerator<BoardSnapshot> {
  const client = browserClient();
  // No browser client (feature-disabled build) or no session: the spike
  // degrades to the snapshot + the engine's durable poll — visible on
  // the usage page as 0 joins, never a thrown stream.
  if (!client) {
    recordSnapshot();
    yield await getBoardSnapshot(boardId);
    return;
  }
  const token = await realtimeAuthToken(client);
  if (!token) {
    recordSnapshot();
    yield await getBoardSnapshot(boardId);
    return;
  }

  const channels: RealtimeChannel[] = [];
  const batch: FoldEvent[] = [];
  let wake: (() => void) | undefined;
  let pending = false;
  const tagNameOf = makeVocabulary();
  /** The tag vocabulary: seeded by the initial snapshot's chips, kept
   *  current by tag events — the browser twin of the server stream's
   *  tagNames map (attaches resolve at plan time, no fetch). */
  function makeVocabulary(): { map: Map<string, string>; tagNameOf: TagNameOf } {
    const map = new Map<string, string>();
    return { map, tagNameOf: (tagId) => map.get(tagId) };
  }

  const onBroadcast = (payload: unknown): void => {
    const envelope = decodeRtEnvelope(payload);
    if (!envelope) {
      recordDecodeMiss();
      return;
    }
    recordEvent(envelopeBytes(envelope));
    // The latency driver (usage page) matches its writes against card
    // events by id — the arrival time is the sample.
    if (envelope.entity === 'card' && envelope.id) spikeLastCardEventAt(envelope.id, Date.now());
    const { events, known } = envelopeToFoldEvents(envelope, tagNameOf.tagNameOf);
    if (!known) return; // counted as received, not foldable
    for (const event of events) {
      if (event.kind === 'tag-upsert') tagNameOf.map.set(event.row.id, event.row.name);
    }
    batch.push(...events);
    pending = true;
    wake?.();
  };

  const join = (topic: string): void => {
    const startedAt = Date.now();
    const channel = client.channel(topic, { config: { private: true } });
    channels.push(channel);
    channel.on('broadcast', { event: '*' }, ({ payload }: { payload: unknown }) =>
      onBroadcast(payload),
    );
    void channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        const ms = Date.now() - startedAt;
        recordJoin(ms);
        sampleJoinMs(ms);
      }
    });
  };

  // The board topic first (it is the data plane's subject); the
  // workspace topic joins once the snapshot names the board's workspace.
  join(boardTopic(boardId));

  try {
    let current = await getBoardSnapshot(boardId);
    recordSnapshot();
    // Seed the vocabulary: the initial snapshot's chips ARE the tag
    // rows' names (the same data the tags topic re-ships on changes).
    for (const card of current.cards)
      for (const tag of card.tags) tagNameOf.map.set(tag.id, tag.name);
    const workspaceId = current.board.workspace_id;
    if (workspaceId) join(workspaceTopic(workspaceId));
    yield current;

    while (true) {
      if (!pending) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      wake = undefined;
      pending = false;
      await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_MS));
      if (pending) continue; // the burst is still arriving — debounce again
      const events = batch.splice(0, batch.length);
      if (events.length === 0) continue;
      const startedAt = Date.now();
      const plan = planFold(events);
      if (plan.resync || plan.cardTouches.size > 0) {
        // Visibility-shaping rows, or an attach whose name the vocabulary
        // never learned: a full local re-snapshot (counted — the usage
        // page's events-vs-snapshots row is the spike's honesty meter).
        current = await getBoardSnapshot(boardId);
        recordSnapshot();
        for (const card of current.cards)
          for (const tag of card.tags) tagNameOf.map.set(tag.id, tag.name);
      } else {
        const next: BoardSnapshot = {
          ...current,
          lists: current.lists.slice(),
          cards: current.cards.slice(),
        };
        applyFold(next, plan, []);
        current = next;
      }
      recordFold(Date.now() - startedAt);
      yield current;
    }
  } finally {
    for (const channel of channels) void client.removeChannel(channel);
  }
}
