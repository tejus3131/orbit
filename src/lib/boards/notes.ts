import { createSupabaseRequestClient } from '../../server/supabase';
import { orbitFromPostgrest } from '../errors/catalogue';
import { assertId, requireUser } from './helpers';

/** What agents write for the next run, on a card or on a board (0158). It is
 *  read when someone opens it and is not part of the board's live data. */
export type NotesSubject = { card_id: string } | { board_id: string };
export type AgentNotes = {
  text: string;
  version: number;
  updated_at?: string | null;
  author_name?: string | null;
  connection_name?: string | null;
};

const subjectArg = (subject: NotesSubject) =>
  'card_id' in subject
    ? { card_id: assertId(subject.card_id, 'card id') }
    : { board_id: assertId(subject.board_id, 'board id') };

export async function getNotes(subject: NotesSubject): Promise<AgentNotes> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const p_arg = subjectArg(subject);
  const user = await requireUser(supabase);
  const { data, error } = await supabase.rpc('mcp_get_notes', { p_user_id: user.id, p_arg });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not load the notes');
  return (data as unknown as { data: AgentNotes }).data;
}

/** Refused with a conflict when the notes changed since `version` was read. */
export async function setNotes(
  subject: NotesSubject,
  text: string,
  version: number,
): Promise<number> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const p_arg = { ...subjectArg(subject), text: String(text), expected_version: Number(version) };
  const user = await requireUser(supabase);
  const { data, error } = await supabase.rpc('mcp_set_notes', { p_user_id: user.id, p_arg });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not save the notes');
  return (data as unknown as { data: { version: number } }).data.version;
}
