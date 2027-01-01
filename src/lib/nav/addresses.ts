// Every app address in one place (ADR-0036). Pure: the server middleware,
// the router and the tests share it.
//
// Three kinds of address:
//  * public  — `/`, `/auth`, `/terms`, `/privacy`, `/contact`, `/blog`:
//              no session, no frame.
//  * app     — needs a session and lives in the frame. A thing in a workspace
//              has ONE canonical address under it: `/w/:ws/b/:board`,
//              `/w/:ws/p/:person`, `/w/:ws/t/:team`, `/w/:ws/c/:conversation`.
//  * entry   — `/b/:id`, `/c/:id`, `/f/:id`, `/m/:id`, `/t/:id`, `/p/:id`, `/u/:id`, `/s/:code`, `/open`
//              name something without its workspace (an email, a push, a chip,
//              a shared link). They look it up and replace themselves with
//              the canonical address.
import { safeNext } from '../next-path';
import { isAppPath } from './app-paths';
import { decodeShare } from './share';

/** The account area. */
export const HOME = '/home';
/** Where the app starts: the last place you were, else Home. */
export const OPEN = '/open';
/** The one sign-in and sign-up page; only for the signed out. */
export const AUTH = '/auth';
/** The same page with the form for new people open. */
export const CREATE_ACCOUNT = '/auth?form=create';
/** Name, picture and the terms, once after the first sign-in (ADR-0044). */
export const WELCOME = '/welcome';
export const TERMS = '/terms';
export const PRIVACY = '/privacy';
/** What we record and why, in plain words. */
export const USAGE_DATA = '/usage-data';
export const CONTACT = '/contact';
export const MCP_DOCS = '/docs/mcp';
export const BLOG = '/blog';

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
/** Teams are a tab of the People page. */
export const teamsPath = (workspaceId: string) => `${peoplePath(workspaceId)}?tab=teams`;
export const tagsPath = (workspaceId: string) => `/w/${workspaceId}/tags`;
export const tagPath = (workspaceId: string, tagId: string) => `/w/${workspaceId}/tags/${tagId}`;
export const settingsPath = (workspaceId: string) => `/w/${workspaceId}/settings`;
export const agentPath = (tokenId: string) => `${HOME}/agents/${tokenId}`;

/** The canonical address when the workspace is known, else the entry address
 *  that finds it. */
export const boardPath = (boardId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/b/${boardId}` : `/b/${boardId}`;
/** A direct message or a channel. */
export const conversationPath = (channelId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/c/${channelId}` : `/c/${channelId}`;
/** One file, for whoever may read where it was put. */
export const filePath = (fileId: string) => `/f/${fileId}`;
/** The channels of a workspace, to find and join them. */
export const channelsPath = (workspaceId: string) => `/w/${workspaceId}/channels`;
export const teamPath = (teamId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/t/${teamId}` : `/t/${teamId}`;
/** `personId` is the person's team in that workspace. */
export const personPath = (personId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/p/${personId}` : `/p/${personId}`;

/** Pages that need the terms accepted first: the app, joining a workspace and
 *  connecting an agent. Taking your data or your account away never does. */
export const needsTerms = (pathname: string): boolean =>
  (isAppPath(pathname) && pathname !== accountPath('data')) ||
  pathname.startsWith('/invite/') ||
  pathname === '/mcp/authorize';

export const welcomeHref = (path: string): string =>
  safeNext(path) ? `${WELCOME}?next=${encodeURIComponent(path)}` : WELCOME;

/** The only page that opens where Orbit does not: leaving the emails. Every other
 *  address shows the closed screen (components/closed). */
export const opensAnywhere = (pathname: string): boolean => pathname.startsWith('/unsubscribe/');

export { APP_PATH_PREFIXES, isAppPath } from './app-paths';

const MOVED: [RegExp, (match: RegExpMatchArray) => string][] = [
  [/^\/sign-in\/?$/, () => AUTH],
  [/^\/legal\/terms\/?$/, () => TERMS],
  [/^\/legal\/privacy\/?$/, () => PRIVACY],
  [/^\/profile\/?$/, () => accountPath('profile')],
  [/^\/connection\/([^/]+)\/?$/, (m) => agentPath(m[1]!)],
  [/^\/w\/([^/]+)\/members\/?$/, (m) => peoplePath(m[1]!)],
  [/^\/s\/([^/]+)\/?$/, (m) => decodeShare(m[1]!) ?? ''],
];

/** The new address for an old one (query and hash kept), or null. Links
 *  already sent in emails and notifications keep working through this. A
 *  shared link (`/s/:code`) is expanded here too; it carries its own query,
 *  so nothing is appended to it. */
export function forwardAddress(pathname: string, rest = ''): string | null {
  for (const [pattern, to] of MOVED) {
    const match = pathname.match(pattern);
    if (!match) continue;
    const target = to(match);
    if (!target) return null;
    return pathname.startsWith('/s/') ? target : target + rest;
  }
  return null;
}
