// The auth data layer: server functions the UI calls directly.
//
// Identity is Supabase Auth (magic link) carried in Supabase cookies via
// @supabase/ssr — RLS is the security layer, and getMe() reads through the
// same request-scoped client so every row obeys the caller's policies.
import { GET } from '@solidjs/web/server-functions';
import { formAction } from '@solidjs/router';
import { getRequestEvent, redirect } from '@solidjs/web';
import { parseCookie, stringifySetCookie } from 'cookie';

import { consentOf, type Consent, type ConsentRow } from './consent-rules';
import { safeNext } from './next-path';
import { friendlyError } from '../server/friendly';
import { providerError, signInRequested, startProviderSignIn } from '../server/auth-provider';
import { sendEvents } from '../server/events';
import { orbitFromPostgrest } from './errors/catalogue';
import {
  clientIpKey,
  retryAfterSeconds,
  SIGN_IN_EMAIL_LIMIT,
  takeKeyedLimit,
} from '../server/rate-limit';
import { rememberRecorded } from '../server/recorded';
import { refreshSettingDefaults } from '../server/setting-defaults';
import {
  createSupabaseDetachedClient,
  createSupabaseRequestClient,
  createSupabaseServiceClient,
} from '../server/supabase';
import type { GivenDefaults } from './setting-defaults';
import { requireFreshUser } from './require-user';
import { removePushSubscription } from './push';
import { offlineQuery, shellRenderHold } from './offline-query';
import type { Database } from '../types/database.generated';

export type Profile = Database['public']['Tables']['accounts']['Row'];
export type MeProfile = Pick<
  Profile,
  'id' | 'email' | 'display_name' | 'avatar_url' | 'has_passkey' | 'theme' | 'created_at'
> & {
  priority_colors: boolean;
  /** The defaults a flag gave this person, for settings they never chose. */
  given_defaults: GivenDefaults;
  /** Missing only on a profile an older version saved on this device. */
  consent?: Consent;
};

const PROFILE =
  'id, email, display_name, avatar_url, has_passkey, theme, priority_colors, created_at, ' +
  'setting_defaults(key, value), status_settings(agent_notices), ' +
  'account_consents(terms_version, tracking, tracking_answered_at, tracking_refusals)';

type ProfileRow = Omit<MeProfile, 'priority_colors' | 'given_defaults' | 'consent'> & {
  priority_colors: boolean | null;
  setting_defaults: { key: string; value: unknown }[];
  status_settings: { agent_notices: boolean | null } | null;
  account_consents: ConsentRow | null;
};

function profileOf(row: ProfileRow): MeProfile {
  const {
    setting_defaults: given,
    status_settings: status,
    priority_colors: colors,
    account_consents: consents,
    ...me
  } = row;
  const country = getRequestEvent()?.request.headers.get('cf-ipcountry') ?? null;
  const chosen: Record<string, unknown> = {
    agent_notices: status?.agent_notices,
    priority_colors: colors,
  };
  const defaults: GivenDefaults = Object.fromEntries(
    given.filter(({ key }) => chosen[key] == null).map(({ key, value }) => [key, value === true]),
  );
  return {
    ...me,
    priority_colors: colors ?? defaults.priority_colors ?? false,
    given_defaults: defaults,
    consent: consentOf(consents, country, Date.now()),
  };
}

/** Who is signed in, from their profile row (RLS: own + peers). The
 *  query wraps the server read with the offline contract (#254):
 *  network first, the saved identity on a transport failure, and a
 *  server "no session" always winning — so an offline reload still
 *  knows who is signed in (and the user-scoped cache stays readable),
 *  while a real sign-out is never mistaken for the network's silence. */
const readMe = GET(async (): Promise<MeProfile | null> => {
  'use server';
  // The offline shell's build render (#254): never answer — the shell
  // document must carry no session state at all.
  const hold = shellRenderHold();
  if (hold) return hold;
  const supabase = createSupabaseRequestClient();
  // Profile surface: the fallback below synthesizes email and created_at
  // from the Auth user object — fields claims don't faithfully carry
  // (created_at isn't a claim; email is minted at token issue) — so this
  // one stays on the fresh gate (card #127).
  const user = await requireFreshUser(supabase);
  if (!user) return null;
  const read = async () => {
    const { data } = await supabase
      .from('accounts')
      .select(PROFILE)
      .eq('id', user.id)
      .maybeSingle<ProfileRow>();
    return data;
  };
  let row = await read();
  if (row && (await refreshSettingDefaults(row))) row = await read();
  if (row) rememberRecorded(user.id, row.account_consents?.tracking === true);
  // The profiles trigger mirrors every new auth user; the fallback covers
  // a user that predates it.
  return (
    (row && profileOf(row)) ?? {
      id: user.id,
      email: user.email ?? '',
      display_name: user.email?.split('@')[0] ?? '',
      avatar_url: null,
      has_passkey: false,
      theme: 'system',
      priority_colors: false,
      given_defaults: {},
      consent: consentOf(null, null, 0),
      created_at: user.created_at ?? new Date().toISOString(),
    }
  );
});

export const getMe = offlineQuery('me', () => 'me', readMe, null);

/**
 * End the server session an offline sign-out left behind (#254), called
 * the moment the network returns. The device cleared its own cookies
 * when the user signed out, so the session to revoke arrives as the
 * cookie header kept aside then; the request's own cookies are not
 * touched, so a sign-in made since survives. `scope` mirrors
 * `signOut`/`signOutAllDevices` (#238). Throws when Auth could not be
 * reached, so the caller keeps the sign-out pending.
 */
export async function endServerSession(
  scope: 'local' | 'global',
  keptCookies: string,
): Promise<boolean> {
  'use server';
  if (!keptCookies) return true;
  const supabase = createSupabaseDetachedClient(String(keptCookies));
  const { error } = await supabase.auth.signOut({ scope: scope === 'global' ? 'global' : 'local' });
  // A 4xx is Auth saying the session is already gone: nothing to retry.
  const status = error?.status;
  if (error && (!status || status >= 500 || status === 429)) throw new Error('Sign-out pending');
  return true;
}

/**
 * Send a magic-link email. Works as a plain form post before hydration;
 * on success we land on /auth?sent=1 to show the "check your inbox"
 * state.
 */
export const signIn = formAction(async (formData: FormData) => {
  'use server';
  const email = String(formData.get('email') ?? '')
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw friendlyError('Enter a valid email address');
  }
  const request = getRequestEvent()?.request;
  if (!request) throw new Error('signIn: no request event');
  const origin = new URL(request.url).origin;

  // Where to land after the link is redeemed (invite flow); same-origin
  // paths only. It rides a short-lived cookie: the email's redirect_to
  // must stay EXACTLY `${origin}/auth/confirm` to match the auth
  // allowlist — a query string would break the match and GoTrue would
  // fall back to its site URL.
  const rawNext = String(formData.get('next') ?? '');
  const next = safeNext(rawNext);
  if (next) {
    getRequestEvent()?.response.headers.append(
      'set-cookie',
      stringifySetCookie({
        name: 'ob_next',
        value: next,
        path: '/',
        sameSite: 'lax',
        maxAge: 3600,
      }),
    );
  }

  const supabase = createSupabaseRequestClient();

  // The sign-in email ceiling (5 per minute per caller, 0120): counted
  // here, before the email is sent, keyed by the hashed platform-set
  // address. No platform header (local development) leaves the request
  // uncounted, like the seed's relaxed ceilings. The refusal is the
  // form's own rate-limit copy (the same text providerError uses when
  // Auth itself throttles), with the standard Retry-After beside it.
  const ipKey = await clientIpKey(request);
  if (ipKey) {
    const waitMs = await takeKeyedLimit(createSupabaseServiceClient(), SIGN_IN_EMAIL_LIMIT, ipKey);
    if (waitMs > 0) {
      getRequestEvent()?.response.headers.append('Retry-After', String(retryAfterSeconds(waitMs)));
      throw friendlyError('Too many attempts — wait a minute and try again.');
    }
  }

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo: `${origin}/auth/confirm`,
      // Where Orbit is not open nobody new joins. The page says the same as
      // always, so it never tells whether an address has an account.
      shouldCreateUser: !getRequestEvent()?.locals.closedCountry,
    },
  });
  if (error && !(error.code === 'otp_disabled' || error.code === 'signup_disabled'))
    throw friendlyError(providerError(error));
  sendEvents([signInRequested('email', formData)]);

  throw redirect('/auth?sent=1');
});

/**
 * The shared body of both sign-out actions: the device's push row goes
 * first — best-effort (#273), while the session can still name it — then
 * the session itself. A removal failure must never block the sign-out:
 * `removePushSubscription` swallows its own errors, and the `.catch`
 * covers the transport between the two server functions. 'use server'
 * keeps the push module out of the client graph; the form actions are
 * its only production callers (tests drive it through the request
 * scope, the same harness as boards/search.test.ts).
 */
export async function signOutBody(scope: 'local' | 'global', pushEndpoint: string): Promise<void> {
  'use server';
  await removePushSubscription(pushEndpoint).catch(() => {});
  const supabase = createSupabaseRequestClient();
  await supabase.auth.signOut({ scope });
}

/**
 * Sign out: ends ONLY this device's session and returns home. Local scope
 * by design (#238) — Supabase's `signOut` defaults to GLOBAL scope, which
 * used to revoke every session for the account from one device. The
 * global variant is a deliberate extra: "Sign out of all devices" in
 * profile settings (`signOutAllDevices`).
 */
export const signOut = formAction(async (formData: FormData) => {
  'use server';
  await signOutBody('local', String(formData.get('push_endpoint') ?? ''));
  throw redirect('/');
});

/**
 * Sign out of all devices (global scope): revokes every session for the
 * account — this browser and every other one. Lives behind a
 * confirmation in profile settings, never in the user menu.
 *
 * MCP connections are `api_tokens` rows, not auth sessions: neither
 * sign-out touches them — they stay connected until revoked from
 * /profile. Other devices' push subscriptions are likewise untouched:
 * this action removes only THIS browser's row (the sweep is a separate
 * card's work).
 */
export const signOutAllDevices = formAction(async (formData: FormData) => {
  'use server';
  await signOutBody('global', String(formData.get('push_endpoint') ?? ''));
  throw redirect('/');
});

/**
 * Kick off a Google/GitHub OAuth round-trip. Runs as a plain form post so
 * it works before hydration too: the browser leaves for the provider, the
 * provider returns to Supabase's /auth/v1/callback, and Supabase 302s to
 * OUR /auth/confirm with a PKCE code — the same landing the magic link
 * uses, so session establishment and the `ob_next` hop are shared.
 *
 * The redirect_to must be EXACTLY `${origin}/auth/confirm` (no query) to
 * match the Supabase Auth URL allowlist; the return path rides the
 * `ob_next` cookie instead. Only the provider id is accepted from the
 * client — the provider list is ours, not the caller's.
 */
export const signInWithProvider = formAction(async (formData: FormData) => {
  'use server';
  const { url } = await startProviderSignIn(formData);
  throw redirect(url);
});

/**
 * Ask for the account to be deleted (ADR-0033). Nothing is removed yet: a
 * 30-day grace follows and signing in cancels it, so every session ends
 * here. A session left open would never sign in again, and the account
 * would be deleted while its owner was still using it.
 */
export async function deleteAccount(): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  // Sensitive: a revoked session is refused at once.
  const user = await requireFreshUser(supabase);
  if (!user) throw new Error('You need to sign in first');

  // One write path (ADR-5, 0145): request_account_deletion owns the
  // safety rules and removes the push subscriptions.
  const { error } = await supabase.rpc('request_account_deletion');
  if (error) {
    throw (
      orbitFromPostgrest(error) ??
      new Error('Could not schedule the deletion — try again in a moment')
    );
  }
  const { error: signOutError } = await supabase.auth.signOut({ scope: 'global' });
  if (signOutError) {
    throw friendlyError('Could not sign you out everywhere — try again in a moment');
  }
  return true;
}

/**
 * A no-op server call whose settle revalidates the route's queries — used
 * after client-side-only changes (passkey registration, theme switch) so
 * the signed-in profile refreshes without a reload.
 */
export async function touch(): Promise<boolean> {
  'use server';
  return true;
}
