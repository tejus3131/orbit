// Where a message is: a board chat, the comments of a card, or a conversation. RLS answers only
// for people who can see it. Deleted ones are found too: their line is still
// there to land on.
import { createSupabaseRequestClient } from '../../server/supabase';
import { AuthRequiredError } from '../auth-required';
import { requireUser } from '../require-user';
import { conversationPath } from './addresses';

export type MessagePlace = {
  /** Null in a direct message or channel, which `channelId` names then. */
  boardId: string | null;
  cardId: string | null;
  channelId?: string | null;
  workspaceId?: string | null;
  seq: number;
};

export async function readMessagePlace(messageId: string): Promise<MessagePlace | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('messages')
    .select('board_id, card_id, channel_id, workspace_id, seq')
    .eq('id', messageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { board_id: boardId, card_id: cardId, seq } = data;
  return boardId
    ? { boardId, cardId, seq }
    : { boardId, cardId, channelId: data.channel_id, workspaceId: data.workspace_id, seq };
}

/** The address that opens the conversation on that message. */
export const messageHref = (id: string, place: Omit<MessagePlace, 'seq'>): string =>
  place.channelId
    ? `${conversationPath(place.channelId, place.workspaceId)}?chat=${id}`
    : place.cardId
      ? `/b/${place.boardId}?card=${place.cardId}&comment=${id}`
      : `/b/${place.boardId}?chat=${id}`;

/** The lookup for screens. It throws when there is no connection. */
export const messagePlace = (id: string): Promise<MessagePlace | null> => readMessagePlace(id);
