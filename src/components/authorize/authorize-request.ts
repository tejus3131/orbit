// Extracted from the MCP authorize route (card #137): pure helpers over
// the OAuth request shape — param trimming, the callback host, loopback
// detection, the connection-name guess, and the "everything" selection.
// Pure code motion: the logic is exactly what it was when it lived in
// the route; no behavior change.
import {
  ACCOUNT_ENTITIES,
  WORKSPACE_ENTITIES,
  type PermissionSelection,
} from '../../lib/mcp-permissions';

/** A search param read as the trimmed string the flow expects. */
export function trimmedParam(value: unknown): string {
  return String(value ?? '').trim();
}

/** The state param, or null when absent. */
export function stateParam(value: unknown): string | null {
  return value ? String(value) : null;
}

/** The visible host of the callback — that is what a user can reason
 *  about ("is this really my local Cursor?"). */
export function redirectHostOf(redirectUri: string): string {
  try {
    return new URL(redirectUri).host || redirectUri;
  } catch {
    return redirectUri;
  }
}

/** Loopback callbacks are exempt from the host confirmation (local
 *  clients); everything else must be typed in to enable Allow. */
export function isLoopbackRedirect(redirectUri: string): boolean {
  try {
    const host = new URL(redirectUri).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** Apps by the scheme they open with, and by the site they call back on. */
const APPS = new Map(
  Object.entries({
    claude: 'Claude',
    cursor: 'Cursor',
    vscode: 'VS Code',
    windsurf: 'Windsurf',
    'claude.ai': 'Claude',
    'claude.com': 'Claude',
    'chatgpt.com': 'ChatGPT',
    'vscode.dev': 'VS Code',
  }),
);

/** The app as a sentence says it: "Carry on in Cursor". Whole matches only:
 *  a lookalike address must not be called by the name it copies. */
export function appNameOf(redirectUri: string): string {
  try {
    const { protocol, hostname } = new URL(redirectUri);
    const web = protocol === 'https:' || protocol === 'http:';
    return APPS.get(web ? hostname : protocol.slice(0, -1)) ?? 'your app';
  } catch {
    return 'your app';
  }
}

/** The connection's name: pre-filled with a guess from the callback host
 *  (VS Code redirects via vscode.dev), editable before Allow. */
export function suggestConnectionName(host: string, loopback: boolean): string {
  const lower = host.toLowerCase();
  if (lower.includes('vscode.dev')) return 'VS Code';
  if (lower.includes('cursor')) return 'Cursor';
  if (lower.includes('claude')) return 'Claude';
  if (lower.includes('chatgpt') || lower.includes('openai')) return 'ChatGPT';
  if (lower.includes('windsurf') || lower.includes('codeium')) return 'Windsurf';
  if (loopback) return 'MCP client';
  return lower || 'MCP connection';
}

/** 'Everything': every action of every entity in every workspace,
 *  private talk too, + the account bucket (the explicit full-power shortcut). */
export function allEverythingSelection(wsIds: string[]): PermissionSelection {
  return {
    workspaces: Object.fromEntries(
      wsIds.map((id) => [
        id,
        Object.fromEntries(
          WORKSPACE_ENTITIES.map((entity) => [entity.id, entity.actions.map((a) => a.id)]),
        ),
      ]),
    ),
    account: Object.fromEntries(
      ACCOUNT_ENTITIES.map((entity) => [entity.id, entity.actions.map((a) => a.id)]),
    ),
  };
}
