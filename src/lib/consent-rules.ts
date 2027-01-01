// What people agree to, and when they may be asked again (ADR-0044). Pure: the
// server, the browser and the tests share it.

/** The terms and privacy policy in force. A new value asks everyone to agree
 *  again, in a small popup (ADR-0064), so change it only when the text changes
 *  in a way people must agree to. When what we record changes too, set
 *  RECORDING_VERSION (recording-version.ts) to the same. */
export const TERMS_VERSION = '2027-01-02';

/** What someone answered, as their account has it. */
export type Consent = {
  /** The version of the terms they accepted, null before the first time. */
  terms: string | null;
  /** Whether they may be recorded; null when they were never asked. */
  tracking: boolean | null;
  /** They said no, and enough time went by to ask once more. */
  askAgain: boolean;
};

export type ConsentRow = {
  terms_version: string | null;
  tracking: boolean | null;
  tracking_answered_at: string | null;
  tracking_refusals: number;
};

const DAY_MS = 24 * 60 * 60_000;
/** Days until we ask again after the first, second and third no; after that,
 *  every second week. */
const WAIT_DAYS = [1, 3, 7] as const;
const LAST_WAIT_DAYS = 14;
/** Elsewhere a no holds for six months: the UK's regulator asks for that, and
 *  most of Europe's do too. */
const ASK_SOON_IN = new Set(['IN', 'US']);
const LONG_WAIT_DAYS = 183;

export function mayAskAgain(row: ConsentRow, country: string | null, now: number): boolean {
  if (row.tracking !== false || !row.tracking_answered_at) return false;
  const days = ASK_SOON_IN.has(country ?? '')
    ? (WAIT_DAYS[Math.max(0, row.tracking_refusals - 1)] ?? LAST_WAIT_DAYS)
    : LONG_WAIT_DAYS;
  return now - Date.parse(row.tracking_answered_at) >= days * DAY_MS;
}

export function consentOf(
  row: ConsentRow | null | undefined,
  country: string | null,
  now: number,
): Consent {
  return {
    terms: row?.terms_version ?? null,
    tracking: row?.tracking ?? null,
    askAgain: row ? mayAskAgain(row, country, now) : false,
  };
}

/** A profile saved on the device before this existed has no consent: it says
 *  nothing, and the next answer from the server does. */
export function mustAcceptTerms(me: { consent?: Consent } | null | undefined): boolean {
  return !!me?.consent && me.consent.terms !== TERMS_VERSION;
}

/** Never agreed to any terms: the welcome page, which also asks who they are. */
export function neverAccepted(me: { consent?: Consent } | null | undefined): boolean {
  return me?.consent?.terms === null;
}

/** Agreed before, and the terms changed since: the popup. */
export function termsChanged(me: { consent?: Consent } | null | undefined): boolean {
  return mustAcceptTerms(me) && !neverAccepted(me);
}

/** The name analytics may show for someone: only after a yes to terms that say
 *  so, and never an email address typed as a name (ADR-0063). */
export function nameToSend(
  me: { display_name: string | null; consent?: Consent } | null,
): string | null {
  if (me?.consent?.tracking !== true || mustAcceptTerms(me)) return null;
  const name = me.display_name?.trim();
  return name && !name.includes('@') ? name : null;
}
