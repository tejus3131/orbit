// Every app address in one place (ADR-0036). Pure: the server middleware,
// the router and the tests share it.

/** Where the app starts. `/` is the landing page. */
export const HOME = '/home';

export const ACCOUNT_SECTIONS = [
  'profile',
  'notifications',
  'appearance',
  'security',
  'agents',
  'data',
] as const;
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];

export const accountPath = (section: AccountSection) => `${HOME}/${section}`;
export const workspacePath = (workspaceId: string) => `/w/${workspaceId}`;
export const peoplePath = (workspaceId: string) => `/w/${workspaceId}/people`;
export const tagsPath = (workspaceId: string) => `/w/${workspaceId}/tags`;
export const settingsPath = (workspaceId: string) => `/w/${workspaceId}/settings`;
export const boardPath = (boardId: string) => `/b/${boardId}`;
export const teamPath = (teamId: string) => `/t/${teamId}`;
export const personPath = (personId: string) => `/p/${personId}`;
export const agentPath = (tokenId: string) => `${HOME}/agents/${tokenId}`;

/** Signed-in pages: they live in the frame, need a session, are never
 *  indexed and open from the offline shell. `/profile`, `/u/` and
 *  `/connection/` are old addresses that still arrive. The service worker
 *  keeps its own copy (it cannot import), checked by a test. */
export const APP_PATH_PREFIXES = [
  '/home',
  '/b/',
  '/w/',
  '/p/',
  '/t/',
  '/u/',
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

const MOVED: [RegExp, (match: RegExpMatchArray) => string][] = [
  [/^\/profile\/?$/, () => accountPath('profile')],
  [/^\/connection\/([^/]+)\/?$/, (m) => agentPath(m[1]!)],
  [/^\/w\/([^/]+)\/members\/?$/, (m) => peoplePath(m[1]!)],
  [/^\/w\/[^/]+\/t\/([^/]+)\/?$/, (m) => teamPath(m[1]!)],
];

/** The new address for an old one (query and hash kept), or null. Links
 *  already sent in emails and notifications keep working through this. */
export function forwardAddress(pathname: string, rest = ''): string | null {
  for (const [pattern, to] of MOVED) {
    const match = pathname.match(pattern);
    if (match) return to(match) + rest;
  }
  return null;
}
