// Profile mutations: display name + avatar. All server functions under
// request-scoped Supabase so RLS applies; validation here gives friendly
// errors before the database ever sees bad data. (Usernames are gone —
// display names are the single identity surface.)
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser, requireFreshUser } from './require-user';
import { orbitFromPostgrest } from './errors/catalogue';

export type ProfileInput = { displayName: string };

/** Save the display name. */
export async function updateProfile(input: ProfileInput): Promise<{ ok: boolean }> {
  'use server';
  const displayName = String(input.displayName ?? '')
    .trim()
    .slice(0, 80);

  const supabase = createSupabaseRequestClient();
  // Everyday: the only field this reads from the user object is the id,
  // and the write is an RLS-scoped own-row update (card #127).
  const user = await requireUser(supabase);
  if (!user) throw new Error('You need to sign in first');

  // One write path (ADR-5): the same per-op function the MCP update_me
  // tool runs, under the caller's own JWT. The 'allow_empty' key is the
  // web's alone (the tool schema does not declare it): the profile form
  // may clear the display name — the app falls back to the email —
  // while agents keep the op's non-empty refusal.
  const { error } = await supabase.rpc('mcp_update_me', {
    p_user_id: user.id,
    p_arg: {
      display_name: displayName,
      allow_empty: displayName === '',
    } as never,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  return { ok: true };
}

/**
 * Persist an uploaded avatar URL (the client uploaded the file itself and
 * hands over the public URL) or clear it with null. The write goes to the
 * Supabase Auth user metadata — the source of truth for the picture, shared
 * with OAuth sign-ins — and a database trigger mirrors the resolved image
 * into profiles.avatar_url. Clearing removes only the upload: the OAuth
 * provider's image, if there is one, shows again.
 */
export async function setAvatarUrl(url: string | null): Promise<boolean> {
  'use server';
  const clean = url === null ? null : String(url).trim();
  if (clean !== null && !/^https?:\/\//.test(clean)) {
    throw new Error('setAvatarUrl: expected an https URL or null');
  }

  const supabase = createSupabaseRequestClient();
  // Sensitive (writes the Auth user object — a profile-security surface):
  // the fresh gate refuses a revoked session up front, and since the
  // write below is itself an Auth-server call, the check adds no new
  // round-trip class here.
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');

  const { error } = await supabase.auth.updateUser({ data: { custom_avatar_url: clean } });
  if (error) throw new Error(error.message);
  return true;
}
