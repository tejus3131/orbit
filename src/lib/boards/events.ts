// The card timeline: the events log reads behind the Settings tab.
// The events log (ADR-4) is append-only — INSERT is the whole story —
// and its bigint identity is monotonic, so ordering never depends on
// timestamps.
import { createSupabaseRequestClient } from '../../server/supabase';
import { EVENTS_PAGE } from '../earlier';
import { logError } from '../logger';
import { assertId, warnSlow } from './helpers';

/** One entry in the card's activity timeline (the Settings tab streams
 *  these live). `detail` carries display-ready values (names, not ids) —
 *  the trail must read correctly long after the rows it describes are
 *  gone. */
export type CardEventRow = {
  id: number;
  kind: string;
  detail: Record<string, unknown>;
  actor_id: string | null;
  created_at: string;
  /** True when the change was made through an MCP connection (an agent). */
  agent?: boolean;
  /** The connection that made it, by the name it had then. */
  connection_name?: string | null;
};

/** The card's timeline — newest last (a trail reads chronologically).
 *  #225: the drawer's page is the newest `limit` (100) rows; older trail
 *  pages load on demand — `before` is the id of the oldest row already
 *  loaded (only events with a LOWER id come back). */
export async function getCardEvents(
  cardId: string,
  before?: number,
  limit = EVENTS_PAGE,
): Promise<CardEventRow[]> {
  'use server';
  return fetchCardEvents(cardId, before, limit);
}

/** The timeline fetch as a PLAIN function — the live producer calls this
 *  (a 'use server' function called from producer context resolves as a
 *  self-RPC that never lands; producers must do plain work). */
async function fetchCardEvents(
  cardId: string,
  before?: number,
  limit = EVENTS_PAGE,
): Promise<CardEventRow[]> {
  const startedAt = Date.now();
  const supabase = createSupabaseRequestClient();
  // The events log (ADR-4): id-ordered — the bigint identity is
  // monotonic, so a same-second burst keeps its order (created_at alone
  // cannot). NEWEST 100, then reversed to the trail's ascending order —
  // foldTimelineBurst trims to the newest page too, so a card with more
  // history than the window opens showing the same window the fold
  // keeps (the oldest-100 read pre-dated the live path and would have
  // self-healed only on the next event).
  let query = supabase
    .from('events')
    .select('id, kind, detail, actor_id, created_at, agent, connection_name')
    .eq('card_id', assertId(cardId, 'card id'))
    // The card's history, not what people were told about it.
    .eq('audience', 'board')
    .order('id', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('id', before);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  warnSlow(startedAt, `card events (${cardId})`);
  return (data ?? [])
    .slice()
    .reverse()
    .map((row) => ({
      id: Number(row.id),
      kind: row.kind,
      detail: (row.detail ?? {}) as Record<string, unknown>,
      actor_id: row.actor_id,
      created_at: row.created_at,
      agent: row.agent ?? false,
      connection_name: row.connection_name,
    }));
}

/** Best-effort like logCardEvent: an audit row never blocks the mutation.
 *  The entity may already be gone (a deleted list) — entity_id carries no
 *  FK on purpose, so history survives its entity. */
async function logEntityEvent(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  userId: string,
  kind: string,
  entityType: string,
  entityId: string,
  boardId: string,
  detail: Record<string, unknown>,
): Promise<void> {
  try {
    const { error } = await supabase.rpc('log_event', {
      p_actor_id: userId,
      p_kind: kind,
      p_entity_type: entityType,
      p_entity_id: entityId,
      p_board_id: boardId,
      p_detail: detail as never,
    });
    if (error) logError('events', 'event_log_failed', error);
  } catch (cause) {
    logError('events', 'event_log_failed', cause);
  }
}
