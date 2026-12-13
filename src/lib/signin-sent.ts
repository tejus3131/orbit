// What the sign-in form was last sent, for this tab only, so the inbox
// panel can name the address and send again. Cleared once a session exists.
/** What was typed, so the inbox panel can name the address and resend.
 *  sessionStorage, not the URL: an address never belongs in history. */
const SENT_TO = 'ob_signin_sent';

export type SentTo = { email: string; next: string | null };

export function readSentTo(): SentTo | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SENT_TO) ?? 'null') as SentTo | null;
    return typeof value?.email === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function writeSentTo(value: SentTo): void {
  try {
    sessionStorage.setItem(SENT_TO, JSON.stringify(value));
  } catch {
    // Storage blocked: the panel just can't name the address.
  }
}

export function clearSentTo(): void {
  try {
    sessionStorage.removeItem(SENT_TO);
  } catch {
    // Storage blocked: nothing was kept either.
  }
}
