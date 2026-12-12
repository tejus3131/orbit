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

/** The address Orbit opens on: the last place, else Home. */
export async function openHref(): Promise<string> {
  const saved = safeNext(await cacheGet<string>(KEY));
  return saved && isPlace(saved.split(/[?#]/)[0]!) ? saved : HOME;
}
