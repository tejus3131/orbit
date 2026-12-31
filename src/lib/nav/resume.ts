// Where Orbit opens (ADR-0036): the last page you were on, on this device.
// Kept in the user-scoped cache, which sign-out purges, so a shared device
// never opens on someone else's board. Entry addresses and the launcher are
// never remembered: they only ever pass through.
import { cacheGet, cachePut } from '../cache';
import { safeNext } from '../next-path';
import { HOME } from './addresses';

const KEY = 'last-place';

/** A page worth coming back to, as opposed to an address that forwards. */
export function isPlace(pathname: string): boolean {
  return /^\/(home|search|w\/[^/]+)(\/|$)/.test(pathname);
}

export function rememberPlace(pathname: string, search: string): void {
  if (isPlace(pathname)) cachePut(KEY, pathname + search);
}

/** Longer than any healthy read of the device's storage. */
const GIVE_UP_MS = 2_000;

/** The address Orbit opens on: the last place, else Home. Storage that
 *  refuses or never answers costs the last place, not the way in. */
export async function openHref(): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const saved = safeNext(
    await Promise.race([
      cacheGet<string>(KEY).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), GIVE_UP_MS);
      }),
    ]),
  );
  clearTimeout(timer);
  return saved && isPlace(saved.split(/[?#]/)[0]!) ? saved : HOME;
}
