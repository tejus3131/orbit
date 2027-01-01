// Which paths are signed-in pages. Its own module so the share codec can use it
// without importing the address builders.

/** Signed-in pages: they live in the frame, need a session, are never
 *  indexed and open from the offline shell. `/profile`, `/u/` and
 *  `/connection/` are old addresses that still arrive. The service worker
 *  keeps its own copy (it cannot import), checked by a test. */
export const APP_PATH_PREFIXES = [
  '/home',
  '/open',
  '/b/',
  '/c/',
  '/f/',
  '/m/',
  '/w/',
  '/p/',
  '/t/',
  '/u/',
  '/s/',
  '/search',
  '/profile',
  '/connection/',
] as const;

export function isAppPath(pathname: string): boolean {
  return APP_PATH_PREFIXES.some((prefix) =>
    prefix.endsWith('/')
      ? pathname.startsWith(prefix)
      : pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
