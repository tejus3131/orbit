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
import { sameQuote, type Quote } from './quote';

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
  connection_name?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_as?: 'author' | 'owner' | 'admin' | 'team_admin' | 'channel_manager' | null;
  deleted_as_team_id?: string | null;
  quote?: Quote | null;
};

/** A message on its way: what the send, its replay from the queue and a
 *  colleague's relay all draw before the database answers. */
export function addPendingRow<T extends ChatRow>(
  draft: { list: T[] },
  payload: {
    tempId: string;
    body: string;
    author: string;
    authorId: string | null;
    avatarUrl: string | null;
    createdAt: string;
    clientOp: string;
    quote?: Quote | null;
  },
): void {
  if (draft.list.some((row) => row.id === payload.tempId)) return;
  const row: ChatRow = {
    id: payload.tempId,
    body: payload.body,
    author: payload.author,
    author_id: payload.authorId,
    avatar_url: payload.avatarUrl,
    created_at: payload.createdAt,
    edited_at: null,
    client_op: payload.clientOp,
    ...(payload.quote ? { quote: payload.quote } : {}),
  };
  draft.list = [...draft.list, row as T].sort(bySeq);
}

const bySeq = (a: ChatRow, b: ChatRow): number =>
  chatSeq(a) - chatSeq(b) || +new Date(a.created_at) - +new Date(b.created_at);

/**
 * The stable identity of a chat row across the provisional→durable id
 * swap (#230): the create's client_op when the row carries one (it
 * rides the wire with the row, temp and durable alike), the id
 * otherwise. UI state that must survive the swap — an open editor, an
 * armed delete — addresses rows by this key, never by the id, which the
 * swap rewrites mid-interaction.
 */
export const chatRowKey = (row: Pick<ChatRow, 'id' | 'client_op'>): string =>
  row.client_op ?? row.id;

/** Equal chat rows, compared per key — NOT by JSON string. A row that
 *  swapped identity in place keeps the optimistic prediction's key
 *  order (durable fields spliced in after), while the server's rows
 *  arrive in the query's order; JSON.stringify is key-ORDER sensitive,
 *  so it would call the unchanged swapped row "changed" and replace
 *  its object one fold after the swap — tearing down the very DOM the
 *  in-place swap went to the trouble of preserving (#230 reopened).
 *  Per-key compare also tolerates an `undefined`-valued key against a
 *  missing one (JSON drops both). */
const sameRow = (a: ChatRow, b: ChatRow): boolean =>
  [...Object.keys(a), ...Object.keys(b)].every((key) =>
    key === 'quote'
      ? sameQuote(a.quote, b.quote)
      : a[key as keyof ChatRow] === b[key as keyof ChatRow],
  );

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
 * pre-#230 swap, one frame instead of in place) — UNLESS a surface is
 * interacting with it (`hold`, #230 reopened): an editor with a typed
 * draft. The held row swaps identity in
 * place like a guarded one, so its DOM — focus and draft included — is
 * not torn down mid-interaction. The hold applies only while the swap is
 * actually happening this pass (a durable twin under a different id);
 * a held row that is already durable folds normally, so remote edits
 * still land on it.
 *
 * `hold` is the held row's `chatRowKey` (its client_op), not an id.
 */
export function mergeChatRows<T extends ChatRow>(
  draft: { list: T[] },
  server: T[],
  keep: ReadonlySet<string>,
  hold: string | null = null,
): void {
  // Durable rows by client_op — the key that survives the temp→real id
  // swap. Null ops (rows minted outside this client, e.g. MCP) never
  // match: a kept provisional row always carries one.
  const byOp = new Map<string, T>();
  for (const row of server) if (row.client_op) byOp.set(row.client_op, row);
  // #230 reopened — a UI hold keeps its row through THIS pass's swap:
  // only when the row is provisional and its durable twin is here
  // (different id, same client_op). No twin means no swap — a failed
  // create still reverts (the row must not linger behind an open
  // editor) — and a held durable row — the hold outlives the swap it
  // was opened for — must not turn into a local-wins guard, or remote
  // edits would stop landing on it.
  const held = (row: T): boolean => {
    if (hold === null || row.client_op !== hold) return false;
    const twin = byOp.get(row.client_op);
    return twin !== undefined && twin.id !== row.id;
  };
  const kept = draft.list.filter((row) => keep.has(row.id) || held(row));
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
    if (durable.quote) row.quote = durable.quote;
    if (row.connection_name === undefined) row.connection_name = durable.connection_name;
    // #230 reopened — the tombstone fields an optimistic create never
    // carried: adopt the durable values so the swapped row compares
    // EQUAL to its server twin on the next fold and is never replaced
    // (a replacement one fold later — the post-echo refresh, 2.5s
    // after the ACK — tore the editor's DOM down all over again). An
    // in-flight DELETE's optimistic stamps (a value, never undefined)
    // always win over the durable ones.
    if (row.deleted_at === undefined) row.deleted_at = durable.deleted_at ?? null;
    if (row.deleted_by === undefined) row.deleted_by = durable.deleted_by ?? null;
    if (row.deleted_as === undefined) row.deleted_as = durable.deleted_as ?? null;
    if (row.deleted_as_team_id === undefined)
      row.deleted_as_team_id = durable.deleted_as_team_id ?? null;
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
        // object so <For> (keyed by reference) reuses the DOM —
        // compared per key (see sameRow), never by JSON string.
        if (!old) return { ...row };
        if (sameRow(old, row)) return old;
        // A held row's content changes in place: the follow-up's echo
        // (server edit stamp vs the optimistic one) lands while the
        // editor is still open, and a fresh object would tear its DOM.
        if (hold !== null && old.client_op === hold) return Object.assign(old, row);
        return { ...row };
      }),
    ...adopted,
  ].sort(bySeq);
  if (draft.list.length !== merged.length || draft.list.some((row, i) => row !== merged[i])) {
    draft.list = merged;
  }
}
