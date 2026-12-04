// The stable route PATTERN for telemetry and server logs (card #122's
// "route pattern"): the same vocabulary the perf marks use ('board',
// 'search', …), so a `ui_error`/`client_error` line slices next to
// `page_open`/`panel_open` — and a raw path with ids in it never
// travels. Pure: client reporters and the server logger both read it.

/** Map a pathname to its stable route name — never the raw path. */
export function routeNameOf(pathname: string): string {
  if (pathname === '/' || pathname === '') return 'dashboard';
  if (pathname === '/search') return 'search';
  if (pathname === '/profile') return 'profile';
  if (pathname.startsWith('/b/')) return 'board';
  if (pathname.startsWith('/w/') && pathname.endsWith('/members')) return 'members';
  if (pathname.startsWith('/w/') && pathname.includes('/tags/')) return 'tags';
  if (pathname.startsWith('/w/') && pathname.includes('/t/')) return 'team';
  if (pathname.startsWith('/w/')) return 'ws-detail';
  if (pathname.startsWith('/u/')) return 'profile-view';
  if (pathname.startsWith('/connection/')) return 'connection';
  if (pathname.startsWith('/invite/')) return 'invite';
  return 'other';
}
