// The chat-history write-through (ADR-2 keys, card #149). The board chat's
// messages and the card drawer's comments are append-only display records
// that ride cachedStream — but the stream's snapshot key is view-shaped
// (`board-chat:`, `card-comments:`), one copy per surface, and the older
// pages a surface loads live outside any snapshot at all: an offline
// reload painted the newest window and lost the rest of the history.
//
// This module keys the rows by their natural ids — `message:${id}`,
// `comment:${id}` — under board-scoped index keys (`board-chat-ids:`,
// `card-comment-ids:`), so an offline reload paints every row the device
// has seen, newest window and loaded pages alike. The writes go through
// the same cachePut/cacheGet brakes as every other key (generation,
// scope, purge), the index is a bounded page (performance-rules 11), and
// the read side is fill-only: a row the live engine already holds is
// never regressed by its cached copy.
//
// Read-only offline (ADR-26): this module only persists rows a durable
// merge already landed — it queues nothing and invents no write.
import { cacheDelete, cacheGet, cachePut } from './cache';
import { chatSeq } from './boards';

import type { ChatRow } from './chat-rows';

export const messageKey = (id: string) => `message:${id}`;
export const commentKey = (id: string) => `comment:${id}`;
export const boardChatIndexKey = (boardId: string) => `board-chat-ids:${boardId}`;
export const cardCommentsIndexKey = (cardId: string) => `card-comment-ids:${cardId}`;

/** The index's bound. The LRU store is shared with the entity rows
 *  (`card:`, `list:`, …), so the write-through stays a bounded guest in
 *  it: the chat keeps its newest ~300 rows per board, a card its newest
 *  ~100 comments. */
export const CHAT_INDEX_MAX = 300;
export const COMMENTS_INDEX_MAX = 100;

export type ChatRowLike = ChatRow & { id: string };

/** The index entry: the id plus its send sequence — ordering without a
 *  row copy, so the bound below evicts by send order even when the page
 *  that arrives last is the OLDEST one (an "load earlier" page lands
 *  after the newest window did). */
export type ChatIndexEntry = { id: string; seq: number };

/** Write-through one durable page. Fire-and-forget callers (`void
 *  putChatPage(...)`): the write never blocks the surface, and a page
 *  lost to a purge or a scope flip is re-written by the next emission.
 *  Rows land as `rowKey:${id}` entries, the index as the scope's
 *  `{ id, seq }` list kept in send order — once the bound is crossed the
 *  OLDEST rows leave the index with their row keys deleted (a durable
 *  merge deletes what it supersedes, so no ghost row outlives its index
 *  entry). */
export async function putChatPage(
  indexKey: string,
  rowKey: (id: string) => string,
  rows: readonly ChatRowLike[],
  max: number,
): Promise<void> {
  if (rows.length === 0) return;
  const page = rows.map((row) => ({ id: row.id, seq: chatSeq(row) }));
  const prior = (await cacheGet<ChatIndexEntry[]>(indexKey)) ?? [];
  const pageIds = new Set(page.map((entry) => entry.id));
  const merged = [...prior.filter((entry) => !pageIds.has(entry.id)), ...page].sort(
    (a, b) => a.seq - b.seq,
  );
  if (merged.length > max) {
    for (const entry of merged.slice(0, merged.length - max)) cacheDelete(rowKey(entry.id));
    merged.splice(0, merged.length - max);
  }
  for (const row of rows) cachePut(rowKey(row.id), row);
  cachePut(indexKey, merged);
}

/** Write-through a single row whose id is already indexed — the edit or
 *  tombstone an older page's row took optimistically (the durable echo
 *  only re-flows the newest window). */
export function putChatRow(rowKey: (id: string) => string, row: ChatRowLike): void {
  cachePut(rowKey(row.id), row);
}

/** Read a scope's cached rows back, in chat order (send sequence, then
 *  created_at — the same order the surfaces' merges keep). A stale index
 *  entry whose row is gone (evicted, purged) reads as a miss and is
 *  skipped — the index never blocks the read. */
export async function readChatPage<T extends ChatRowLike>(
  indexKey: string,
  rowKey: (id: string) => string,
): Promise<T[]> {
  const entries = (await cacheGet<ChatIndexEntry[]>(indexKey)) ?? [];
  const rows: T[] = [];
  for (const entry of entries) {
    const row = await cacheGet<T>(rowKey(entry.id));
    if (row) rows.push(row);
  }
  return rows.sort(
    (a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at),
  );
}

/** The fill-only filter for a surface's offline cold paint: cached rows
 *  the live engine's window does not already hold. The window's row is
 *  newer than any cache entry (the store wrote it after the entry
 *  landed) — the same never-regress rule the entity store's hydration
 *  keeps (entity-cache.ts). */
export const freshChatRows = <T extends ChatRowLike>(
  rows: readonly T[],
  known: ReadonlySet<string>,
): T[] => rows.filter((row) => !known.has(row.id));
