// Whether this request's person agreed to be recorded. The answer lives with the
// account; a cookie carries it, so that a request need not ask the database. It
// holds the account's id: on a shared browser it says nothing about the next
// person.
import { getRequestEvent } from '@solidjs/web';
import { parseCookie, stringifySetCookie } from 'cookie';

const COOKIE = 'ob_rec';

export function isRecorded(request: Request, accountId: string | null | undefined): boolean {
  if (!accountId) return false;
  return parseCookie(request.headers.get('cookie') ?? '')[COOKIE] === accountId;
}

/** Bring the cookie in step with the account's answer. */
export function rememberRecorded(accountId: string, recorded: boolean): void {
  const event = getRequestEvent();
  if (!event) return;
  const held = parseCookie(event.request.headers.get('cookie') ?? '')[COOKIE];
  if ((held ?? '') === (recorded ? accountId : '')) return;
  event.response.headers.append(
    'set-cookie',
    stringifySetCookie({
      name: COOKIE,
      value: recorded ? accountId : '',
      path: '/',
      sameSite: 'lax',
      httpOnly: true,
      secure: new URL(event.request.url).protocol === 'https:',
      maxAge: recorded ? 60 * 60 * 24 * 365 : 0,
    }),
  );
}
