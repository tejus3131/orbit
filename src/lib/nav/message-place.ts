// Where a message is: a board chat, or the comments of a card. RLS answers only
// for people who can see it. Deleted ones are found too: their line is still
// there to land on.
import { createSupabaseRequestClient } from '../../server/supabase';
import { AuthRequiredError } from '../auth-required';
import { requireUser } from '../require-user';

export type MessagePlace = { boardId: string; cardId: string | null; seq: number };

export async function readMessagePlace(messageId: string): Promise<MessagePlace | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) return null;
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { data, error } = await supabase
    .from('messages')
    .select('board_id, card_id, seq')
    .eq('id', messageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.board_id ? { boardId: data.board_id, cardId: data.card_id, seq: data.seq } : null;
}

/** The address that opens the conversation on that message. */
export const messageHref = (id: string, place: Pick<MessagePlace, 'boardId' | 'cardId'>): string =>
  place.cardId
    ? `/b/${place.boardId}?card=${place.cardId}&comment=${id}`
    : `/b/${place.boardId}?chat=${id}`;

/** The lookup for screens. It throws when there is no connection. */
export const messagePlace = (id: string): Promise<MessagePlace | null> => readMessagePlace(id);
