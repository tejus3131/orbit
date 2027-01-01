// Card comments: the drawer's page reads and the write path. Comment
// bodies are refused over the 4,000-character cap (cleanBody) on both
// web and MCP surfaces (#225), and the chat/comment per-op result shape
// (0104) lives here — the board chat shares it.
import { COMMENTS_PAGE } from '../earlier';
import { createSupabaseRequestClient } from '../../server/supabase';
import {
  pushNotifications,
  type NewNotification,
  type WithheldMentions,
} from '../../server/notify';
import { orbitFromPostgrest } from '../errors/catalogue';
import { NotFoundError } from '../not-found';
import { quoteOf, type Quote } from '../quote';
import { assertId, cleanBody, requireUser } from './helpers';
import { resolveCardId } from './cards';

/** The drawer's comment row. */
export type CommentRow = {
  id: string;
  body: string;
  author: string;
  created_at: string;
  /** Set when the body was edited after posting (the "(edited)" marker). */
  edited_at: string | null;
  /** True when posted through an MCP connection (an agent). */
  agent?: boolean;
  /** The connection it was posted through, by the name it had then. */
  connection_name?: string | null;
  /** Server-assigned send order in its channel. Absent while a provisional
   * row has not been echoed by the database yet. */
  seq?: number | null;
  client_op: string | null;
  /** The author's id + avatar — the chat-style rendering needs both. */
  author_id: string | null;
  avatar_url: string | null;
  /** Tombstone: set when the row was deleted — the body reads empty and
   *  the UI renders the deletion trail instead. */
  deleted_at?: string | null;
  deleted_by?: string | null;
  deleted_as?: 'author' | 'owner' | 'admin' | 'team_admin' | 'channel_manager' | null;
  deleted_as_team_id?: string | null;
  /** The comment this one answers (ADR-0051). Missing on an older saved copy. */
  quote?: Quote | null;
};

/** A stored message as the app reads it: card comments and board chat are
 *  rows of one table. The author and whoever deleted it are person teams;
 *  the screens speak in accounts. */
const WRITER =
  'writer:teams!messages_author_fkey(name, account_id, account:accounts!teams_account_id_fkey(display_name, avatar_url))';
export const MESSAGE_SELECT = `id, body, created_at, edited_at, deleted_at, deleted_as, deleted_as_team_id, seq, client_op, agent, connection_name, ${WRITER}, deleter:teams!messages_deleted_by_fkey(account_id), quoted:reply_to(id, body, deleted_at, agent, ${WRITER})`;

export type MessageRaw = {
  id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
  deleted_as: string | null;
  deleted_as_team_id: string | null;
  seq: number;
  client_op: string | null;
  agent: boolean | null;
  connection_name: string | null;
  writer: WriterRaw;
  deleter: { account_id: string | null } | null;
  quoted?: {
    id: string;
    body: string;
    deleted_at: string | null;
    agent: boolean | null;
    writer: WriterRaw;
  } | null;
};
type WriterRaw = {
  name: string;
  account_id: string | null;
  account: { display_name: string | null; avatar_url: string | null } | null;
} | null;

/** The person team keeps the name of someone whose account is gone. */
const authorOf = (writer: WriterRaw) => ({
  author_id: writer?.account_id ?? null,
  author: writer?.account?.display_name ?? writer?.name ?? 'Someone',
});

export function messageRow(row: MessageRaw): CommentRow {
  return {
    id: row.id,
    body: row.deleted_at ? '' : row.body,
    created_at: row.created_at,
    edited_at: row.edited_at,
    deleted_at: row.deleted_at,
    deleted_by: row.deleter?.account_id ?? null,
    deleted_as: (row.deleted_as as CommentRow['deleted_as']) ?? null,
    deleted_as_team_id: row.deleted_as_team_id,
    seq: row.seq,
    agent: row.agent ?? false,
    connection_name: row.connection_name,
    client_op: row.client_op,
    avatar_url: row.writer?.account?.avatar_url ?? null,
    ...authorOf(row.writer),
    ...(row.quoted
      ? {
          quote: quoteOf({
            ...row.quoted,
            agent: Boolean(row.quoted.agent),
            ...authorOf(row.quoted.writer),
          }),
        }
      : {}),
  };
}

/** One card's comments with author names, newest last. */
export async function getCardComments(
  cardId: string,
  cardClientOp?: string | null,
  /** Pagination cursor: only comments with a LOWER send sequence. */
  before?: number,
  /** Page size — long discussions load incrementally. */
  limit = COMMENTS_PAGE,
): Promise<CommentRow[]> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // A card opened mid-provisional still carries its temp id — resolve the
  // durable row by client_op (RLS gates the lookup to visible cards).
  const resolved = await resolveCardId(supabase, assertId(cardId, 'card id'), cardClientOp);
  let query = supabase
    .from('messages')
    .select(MESSAGE_SELECT)
    .eq('card_id', resolved)
    .order('seq', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('seq', before);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  // Newest-first from the database → chronological for display.
  return ((data ?? []) as unknown as MessageRaw[]).slice().reverse().map(messageRow);
}

/** The per-op chat/comment result: the minted row, the delivered and
 *  withheld mention reports, and the loud notification rows (web push
 *  fan-out; the edge function only serialises "data"). */
export type ChatOpResult = {
  data?: {
    message?: {
      id?: string;
      created_at?: string;
      author_id?: string;
      author_name?: string;
      avatar_url?: string | null;
    };
    delivered_mentions?: string[];
    withheld_mentions?: WithheldMentions;
  };
  notifications?: {
    user_id: string;
    kind: string;
    card_id: string | null;
    board_id: string | null;
    actor_id: string | null;
    body: string | null;
    href?: string | null;
    /** The channel's name; empty for a direct message. */
    where?: string | null;
  }[];
};

/** The op's loud rows (0104) → the push fan-out's input shape. */
export function notificationRows(data: unknown): NewNotification[] {
  const rows = ((data as ChatOpResult | null)?.notifications ??
    []) as ChatOpResult['notifications'];
  return (rows ?? []).map((row) => ({
    userId: row.user_id,
    kind: row.kind as NewNotification['kind'],
    cardId: row.card_id,
    boardId: row.board_id,
    actorId: row.actor_id,
    body: row.body,
    href: row.href ?? null,
    where: row.where ?? null,
  }));
}

/** Post a comment through the single write path (ADR-5): the same
 *  per-op function the MCP add_comment tool runs, under the caller's
 *  own JWT — seq allocation, the trail event, access-checked mention
 *  notifications (with the withheld report) and backlinks all land in
 *  ONE transaction. Returns the minted row (for instant relays). */
export async function addComment(
  cardId: string,
  body: string,
  clientOp?: string,
  cardClientOp?: string | null,
  /** The comment of the same card this one answers. */
  replyTo?: string | null,
): Promise<{
  id: string;
  createdAt: string;
  author: string;
  authorId: string;
  avatarUrl: string | null;
  /** Mention targets that could not be notified (no board access) —
   *  the shared op shape, surfaced for the access panel. */
  withheld: WithheldMentions;
}> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(cardId, 'card id');
  const text = cleanBody(body, 'Comment');
  const user = await requireUser(supabase);
  const { data, error } = await supabase.rpc('mcp_add_comment', {
    p_user_id: user.id,
    p_arg: {
      card_id: id,
      body: text,
      // The provisional identity stamps (0012): the sync engine's echo
      // retires the op by client_op; a card opened mid-provisional
      // still carries its temp id — the op resolves it by the card's
      // stamp inside the call.
      ...(clientOp ? { client_op: clientOp } : {}),
      ...(cardClientOp ? { card_client_op: cardClientOp } : {}),
      ...(replyTo ? { reply_to: assertId(replyTo, 'comment id') } : {}),
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not post the comment');
  const result = (data as ChatOpResult | null)?.data;
  const message = result?.message;
  if (!message?.id) throw new Error('Could not post the comment');
  // The op returns the loud notification rows it just inserted; the
  // push fan-out delivers the OS-level push the app always sent. The
  // edge function serialises only "data", so agents never see them.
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

/** Answer what an agent asked on a card (0159): the answer is posted as the
 *  person's own comment, and the question is closed, in one transaction. */
export async function answerQuestion(
  cardId: string,
  questionId: string,
  text: string,
): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const p_card_id = assertId(cardId, 'card id');
  const p_question_id = assertId(questionId, 'question id');
  await requireUser(supabase);
  const { data, error } = await supabase.rpc('answer_card_question', {
    p_card_id,
    p_question_id,
    p_answer: String(text),
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not send that answer');
  await pushNotifications(notificationRows(data));
}

/**
 * Edit a comment through the single write path (ADR-5). RLS decides who
 * may: the author always; anyone's for workspace owners/admins (the
 * same policies the MCP ops run under). An unchanged body is a no-op
 * inside the op — no edit marker, no backlinks.
 */
export async function editComment(commentId: string, body: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(commentId, 'comment id');
  const text = cleanBody(body, 'Comment');
  const user = await requireUser(supabase);
  const { error } = await supabase.rpc('mcp_edit_comment', {
    p_user_id: user.id,
    p_arg: { comment_id: id, body: text } as never,
  });
  if (error) {
    // The not-found race stays typed (#230); catalogue raises carry
    // their own human text (0097).
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') throw new NotFoundError();
    throw orbit ?? new Error('Could not save the comment');
  }
}

/**
 * Soft-delete a comment through the role-scoped RPC (0057): the author
 * always; anyone's for workspace owners/admins and team admins on
 * boards their team can edit. The row becomes a tombstone.
 */
export async function deleteComment(commentId: string): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const id = assertId(commentId, 'comment id');
  await requireUser(supabase);
  const { error } = await supabase.rpc('delete_comment', { p_id: id });
  if (error) {
    // The not-found refusal is the expected race (someone else deleted
    // the comment first) — keep it typed so the browser shows the
    // stable message (#230). Every other catalogue raise (0097) carries
    // its own human text; non-catalogue failures stay generic instead
    // of leaking provider text.
    const orbit = orbitFromPostgrest(error);
    if (orbit?.code === 'NOT_FOUND') throw new NotFoundError();
    throw orbit ?? new Error('Could not delete the comment');
  }
}
