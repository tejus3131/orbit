// The chat-row merge, shared by the board chat and the card drawer's
// comment thread (#230). Both surfaces fold the same shape — a durable
// list of chat rows into a live view whose guarded rows are
// local-wins-until-echo — and both must survive the provisional-id
// window: a just-posted row carries a client temp id until its durable
// echo lands, and an edit or delete queued behind that create still
// guards the row when it does. Extracted so the ordering edges are
// unit-tested once, not twice (the same discipline as board-fold).
//
// This module is PURE: it merges and sorts, nothing else.
import { chatSeq } from './boards';

/** A chat-shaped row: a board message or a card comment (both carry
 *  `client_op`, the create op's identity key across the wire). */
export type ChatRow = {
  id: string;
  body: string;
  author: string;
  author_id: string | null;
  avatar_url: string | null;
  created_at: string;
  edited_at: string | null;
  /** Server-assigned send order; absent while provisional. */
  seq?: number | null;
  client_op: string | null;
  agent?: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_as?: 'author' | 'owner' | 'admin' | 'team_admin' | null;
  deleted_as_team_id?: string | null;
};

/**
 * Fold a durable chat page into the live view's list (#230).
 *
 * Kept rows (guarded by an in-flight op) win over the durable snapshot.
 * The #230 twist — the identity swap: a durable row with the same
 * `client_op` as a KEPT provisional row is that row's echo landing while
 * a follow-up (an edit or delete parked behind the create) still guards
 * it. The durable identity — id, seq, the server's stamps — is adopted
 * ONTO the kept row, whose optimistic content stays; the durable twin
 * enters the view exactly once, through that row. Without the swap the
 * same message would render twice (temp + real) until the follow-up
 * retired, and every id-addressed affordance on it would address a row
 * the database has never seen.
 *
 * A provisional row whose create already retired keeps nothing — it
 * falls out of the list and its durable twin takes its place (the
 * pre-#230 swap, one frame instead of in place).
 */
export function mergeChatRows<T extends ChatRow>(
  draft: { list: T[] },
  server: T[],
  keep: ReadonlySet<string>,
): void {
  const kept = draft.list.filter((row) => keep.has(row.id));
  // Durable rows by client_op — the key that survives the temp→real id
  // swap. Null ops (rows minted outside this client, e.g. MCP) never
  // match: a kept provisional row always carries one.
  const byOp = new Map<string, T>();
  for (const row of server) if (row.client_op) byOp.set(row.client_op, row);
  const adopted = kept.map((row) => {
    if (!row.client_op) return row;
    const durable = byOp.get(row.client_op);
    if (!durable || durable.id === row.id) return row;
    // In place, never a new object: <For> keys by reference, so the
    // row's DOM — and an editor left open inside it while the swap
    // lands — survives; the id attribute updates reactively.
    row.id = durable.id;
    row.created_at = durable.created_at;
    row.author = durable.author;
    row.author_id = durable.author_id;
    row.avatar_url = durable.avatar_url;
    if (durable.seq !== undefined) row.seq = durable.seq;
    if (durable.agent !== undefined) row.agent = durable.agent;
    // The optimistic content (body, edit stamp, tombstone) stays: the
    // follow-up's guard holds it until ITS echo lands.
    return row;
  });
  const keptIds = new Set(adopted.map((row) => row.id));
  const prev = new Map(draft.list.map((row) => [row.id, row]));
  const merged = [
    ...server
      .filter((row) => !keptIds.has(row.id))
      .map((row) => {
        const old = prev.get(row.id);
        // Identity-stable: an unchanged durable row keeps its view
        // object so <For> (keyed by reference) reuses the DOM.
        return old && JSON.stringify(old) === JSON.stringify(row) ? old : { ...row };
      }),
    ...adopted,
  ].sort((a, b) => chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at));
  if (draft.list.length !== merged.length || draft.list.some((row, i) => row !== merged[i])) {
    draft.list = merged;
  }
}
