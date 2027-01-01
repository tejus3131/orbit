// The stable route PATTERN for telemetry and server logs (card #122's
// "route pattern"): the same vocabulary the perf marks use ('board',
// 'search', …), so a sanitized `$exception` line slices next to
// `page_open`/`panel_open` — and a raw path with ids in it never
// travels. Pure: client reporters and the server logger both read it.

/** Map a pathname to its stable route name — never the raw path. */
export function routeNameOf(pathname: string): string {
  if (pathname === '/' || pathname === '') return 'landing';
  if (pathname === '/auth') return 'sign-in';
  if (pathname === '/welcome') return 'welcome';
  if (pathname === '/home') return 'home';
  if (pathname.startsWith('/home/agents/')) return 'connection';
  if (pathname.startsWith('/home/')) return 'profile';
  if (pathname === '/search') return 'search';
  if (pathname.startsWith('/b/') || /^\/w\/[^/]+\/b\//.test(pathname)) return 'board';
  if (/^\/w\/[^/]+\/t\//.test(pathname)) return 'team';
  if (/^\/w\/[^/]+\/p\//.test(pathname)) return 'profile-view';
  if (pathname.startsWith('/c/') || /^\/w\/[^/]+\/c\//.test(pathname)) return 'conversation';
  if (/^\/w\/[^/]+\/channels\/?$/.test(pathname)) return 'channels';
  if (pathname.startsWith('/w/') && pathname.endsWith('/people')) return 'members';
  if (pathname.startsWith('/w/') && pathname.endsWith('/settings')) return 'ws-settings';
  if (pathname.startsWith('/w/') && pathname.includes('/tags')) return 'tags';
  if (pathname.startsWith('/w/')) return 'dashboard';
  // A message's address goes on to its board.
  if (pathname.startsWith('/m/')) return 'board';
  if (pathname.startsWith('/t/')) return 'team';
  if (pathname.startsWith('/f/')) return 'file';
  if (pathname.startsWith('/p/') || pathname.startsWith('/u/')) return 'profile-view';
  if (pathname.startsWith('/invite/')) return 'invite';
  if (pathname.startsWith('/unsubscribe/')) return 'unsubscribe';
  return 'other';
}
