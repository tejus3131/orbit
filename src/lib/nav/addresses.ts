// Every app address in one place (ADR-0036). Pure: the server middleware,
// the router and the tests share it.
//
// Three kinds of address:
//  * public  — `/`, `/auth`, `/terms`, `/privacy`, `/contact`, `/blog`:
//              no session, no frame.
//  * app     — needs a session and lives in the frame. A thing in a workspace
//              has ONE canonical address under it: `/w/:ws/b/:board`,
//              `/w/:ws/p/:person`, `/w/:ws/t/:team`.
//  * entry   — `/b/:id`, `/t/:id`, `/p/:id`, `/u/:id`, `/s/:code`, `/open`
//              name something without its workspace (an email, a push, a chip,
//              a shared link). They look it up and replace themselves with
//              the canonical address.
import { decodeShare } from './share';

/** The account area. */
export const HOME = '/home';
/** Where the app starts: the last place you were, else Home. */
export const OPEN = '/open';
/** The one sign-in and sign-up page; only for the signed out. */
export const AUTH = '/auth';
export const TERMS = '/terms';
export const PRIVACY = '/privacy';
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
export const tagsPath = (workspaceId: string) => `/w/${workspaceId}/tags`;
export const tagPath = (workspaceId: string, tagId: string) => `/w/${workspaceId}/tags/${tagId}`;
export const settingsPath = (workspaceId: string) => `/w/${workspaceId}/settings`;
export const agentPath = (tokenId: string) => `${HOME}/agents/${tokenId}`;

/** The canonical address when the workspace is known, else the entry address
 *  that finds it. */
export const boardPath = (boardId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/b/${boardId}` : `/b/${boardId}`;
export const teamPath = (teamId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/t/${teamId}` : `/t/${teamId}`;
/** `personId` is the person's team in that workspace. */
export const personPath = (personId: string, workspaceId?: string | null) =>
  workspaceId ? `/w/${workspaceId}/p/${personId}` : `/p/${personId}`;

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
