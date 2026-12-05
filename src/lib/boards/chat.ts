// The board chat: one message thread per board, same shape as card
// comments. The snapshot read serves both the sync engine's refresh and
// the live producer's chat slice (boardStream refetches it when the
// board_messages table fires).
import { createSupabaseRequestClient } from '../../server/supabase';
import { pushNotifications, type WithheldMentions } from '../../server/notify';
import { orbitFromPostgrest } from '../errors/catalogue';
import { NotFoundError } from '../not-found';
import { assertId, cleanBody, requireUser, warnSlow } from './helpers';
import { notificationRows, type ChatOpResult } from './comments';

/** A board-chat row — same shape as a comment, attached to the board. */
export type BoardMessageRow = {
  id: string;
  body: string;
  author: string;
  author_id: string | null;
  avatar_url: string | null;
  created_at: string;
  /** Server-assigned send order (chat_seq); absent while provisional. */
  seq?: number | null;
  client_op: string | null;
  /** True when posted through an MCP connection (an agent). */
  agent?: boolean;
  /** Set when the body was edited after posting (the "(edited)" marker). */
  edited_at: string | null;
  /** Tombstone: set when the row was deleted — the body reads empty and
   *  the UI renders the deletion trail instead. */
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_as?: 'author' | 'owner' | 'admin' | 'team_admin' | null;
  deleted_as_team_id?: string | null;
};

/**
 * Chat sort key: durable rows sort by their server-assigned send
 * sequence; provisional rows (not yet echoed by the database) sort after
 * everything, by send time. created_at alone cannot order a burst of
 * messages sent within the same instant.
 */
export const chatSeq = (row: { seq?: number | null; created_at: string }): number =>
  row.seq != null ? row.seq : Number.MAX_SAFE_INTEGER;

const CHAT_SELECT =
  'id, body, created_at, edited_at, deleted_at, deleted_by, deleted_as, deleted_as_team_id, seq, client_op, user_id, agent, profiles!board_messages_user_id_fkey(display_name, avatar_url)';

type ChatRaw = {
  id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  deleted_as: string | null;
  deleted_as_team_id: string | null;
  seq: number;
  client_op: string | null;
  user_id: string;
  agent: boolean | null;
  profiles: { display_name: string | null; avatar_url: string | null } | null;
};

function mapChatRows(rows: ChatRaw[]): BoardMessageRow[] {
  return rows.map((row) => ({
    id: row.id,
    body: row.deleted_at ? '' : row.body,
    created_at: row.created_at,
    edited_at: row.edited_at,
    deleted_at: row.deleted_at,
    deleted_by: row.deleted_by,
    deleted_as: (row.deleted_as as BoardMessageRow['deleted_as']) ?? null,
    deleted_as_team_id: row.deleted_as_team_id,
    seq: row.seq,
    agent: row.agent ?? false,
    client_op: row.client_op,
    author_id: row.user_id ?? null,
    avatar_url: row.profiles?.avatar_url ?? null,
    author: row.profiles?.display_name ?? 'Someone',
  }));
}

export async function boardChatSnapshot(
  supabase: ReturnType<typeof createSupabaseRequestClient>,
  boardId: string,
): Promise<BoardMessageRow[]> {
  const startedAt = Date.now();
  const { data, error } = await supabase
    .from('board_messages')
    .select(CHAT_SELECT)
    .eq('board_id', boardId)
    .order('seq', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  warnSlow(startedAt, `board chat snapshot (${boardId})`);
  return mapChatRows((data ?? []).slice().reverse());
}

/** One older chat page (#225): only messages with a LOWER send sequence
 *  than the oldest row already loaded — the same cursor shape as the
 *  drawer's comments (getCardComments' `before`), page size 100 (the
 *  live window's cap, so each click pages a full window). */
export async function getBoardChatPage(
  boardId: string,
  before: number,
  limit = 100,
): Promise<BoardMessageRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const { data, error } = await supabase
    .from('board_messages')
    .select(CHAT_SELECT)
    .eq('board_id', assertId(boardId, 'board id'))
    .lt('seq', before)
    .order('seq', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return mapChatRows((data ?? []).slice().reverse());
}

/** The board's chat as a one-shot snapshot (the sync engine's refresh). */
export async function getBoardChatSnapshot(boardId: string): Promise<BoardMessageRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  return boardChatSnapshot(supabase, assertId(boardId, 'board id'));
}

/** Post to the board chat through the single write path (ADR-5): the
 *  same per-op function the MCP post_board_message tool runs. Returns
 *  the minted row (for optimistic adds). */
export async function postBoardMessage(
  boardId: string,
  body: string,
  clientOp?: string,
): Promise<{
  id: string;
  createdAt: string;
  authorId: string;
  avatarUrl: string | null;
  author: string;
  /** Mention targets that could not be notified (no board access) —
   *  the shared op shape, surfaced for the access panel. */
  withheld: WithheldMentions;
}> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(boardId, 'board id');
  const text = cleanBody(body, 'Message');
  const user = await requireUser(supabase);
  const { data, error } = await supabase.rpc('mcp_post_board_message', {
    p_user_id: user.id,
    p_arg: {
      board_id: id,
      body: text,
      // The provisional-create identity stamp (0012): the sync
      // engine's echo retires the op by it.
      ...(clientOp ? { client_op: clientOp } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not post the message');
  const result = (data as ChatOpResult | null)?.data;
  const message = result?.message;
  if (!message?.id) throw new Error('Could not post the message');
  // The op returns the loud notification rows it just inserted; the
  // push fan-out delivers the OS-level push the app always sent.
  await pushNotifications(notificationRows(data));
  return {
    id: message.id,
    createdAt: message.created_at ?? new Date().toISOString(),
    authorId: message.author_id ?? user.id,
    avatarUrl: message.avatar_url ?? null,
    author: message.author_name ?? 'Someone',
    withheld: result?.withheld_mentions ?? { users: [], teams: [] },
  };
}

/**
 * Edit a board message through the single write path (ADR-5). RLS
 * decides who may: the author always; anyone's for workspace
 * owners/admins (the same policies the MCP ops run under, migration
 * 0038). An unchanged body is a no-op inside the op — no edit marker.
 */
export async function editBoardMessage(messageId: string, body: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(messageId, 'message id');
  const text = cleanBody(body, 'Message');
  const user = await requireUser(supabase);
  const { error } = await supabase.rpc('mcp_edit_board_message', {
    p_user_id: user.id,
    p_arg: { message_id: id, body: text } as never,
  });
  if (error) {
    // Same shape as deleteBoardMessage below: the not-found race stays
    // typed (#230), other catalogue raises carry their own text (0097).
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') throw new NotFoundError();
    throw orbit ?? new Error('Could not save the message');
  }
}

/**
 * Soft-delete a board message through the role-scoped RPC (0057): the
 * author always; anyone's for workspace owners/admins and team admins
 * on boards their team can edit. The row becomes a tombstone — who
 * deleted it and in what role — instead of vanishing.
 */
export async function deleteBoardMessage(messageId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(messageId, 'message id');
  await requireUser(supabase);
  const { error } = await supabase.rpc('delete_board_message', { p_id: id });
  if (error) {
    // Same shape as deleteComment in ./comments: the not-found race stays
    // typed (#230), other catalogue raises carry their own text (0097),
    // and non-catalogue failures stay generic.
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') throw new NotFoundError();
    throw orbit ?? new Error('Could not delete the message');
  }
}
