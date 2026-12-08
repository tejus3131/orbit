// Chat-notification preferences — the Slack-style per-scope control.
// A user picks, for a board's chat (and separately for any card's
// comments): all messages, direct + team mentions, direct mentions only,
// or nothing. Mentions stay loud; "all" also files quiet chat rows.
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';
import { AuthRequiredError } from './auth-required';

export type ChatLevel = 'all' | 'mentions_team' | 'direct' | 'none';

export const CHAT_LEVELS: { value: ChatLevel; label: string; hint: string }[] = [
  { value: 'all', label: 'All messages', hint: 'Every message, quietly' },
  { value: 'mentions_team', label: 'Direct & team mentions', hint: 'Default' },
  { value: 'direct', label: 'Direct mentions only', hint: 'Just @you' },
  { value: 'none', label: 'Nothing', hint: 'Not even mentions' },
];

/** The saved level for a scope — null means "use the default". */
export async function getChatPref(
  scopeType: 'board' | 'card',
  scopeId: string,
): Promise<ChatLevel | null> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) return null;
  const { data } = await supabase.rpc('get_chat_level', {
    p_scope_type: scopeType,
    p_scope_id: scopeId,
  });
  return (data as ChatLevel | null) ?? null;
}

/** Save (or clear with null) the level for a scope. */
export async function setChatPref(
  scopeType: 'board' | 'card',
  scopeId: string,
  level: ChatLevel | null,
): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new AuthRequiredError();
  const { error } = await supabase.rpc('set_chat_level', {
    p_scope_type: scopeType,
    p_scope_id: scopeId,
    p_level: level as string,
  });
  if (error) throw new Error(error.message);
  return true;
}
