// The MCP connection reference data, extracted from the docs route
// (card #137): the advertised endpoint, the setup, the
// rules and the error catalogue (the tools are in mcp-tools.ts). Static content — no signals, no
// fetching (L5: components render, panels take props).
import { env } from 'virtual:solid-env/client';
import { brand } from '../../lib/brand';

// The advertised MCP endpoint derives from the deployment's own base URL
// (baked at build from VITE_APP_URL) so a preview build shows the preview
// endpoint and a prod build shows prod. Falls back to the brand URL only
// for builds that don't advertise a base (local dev).
export const MCP_URL = env.VITE_APP_URL
  ? `${env.VITE_APP_URL.replace(/\/+$/, '')}/api/mcp`
  : `${brand.url.replace(/\/+$/, '')}/api/mcp`;

// The skill people install (#209). Pinned to `main`, the released code: the
// repository's default branch is `preview`, whose skill can describe tools
// production does not have yet.
const SKILL_SOURCE = 'https://github.com/tejus3131/orbit/tree/main/.agents/skills/orbit';
export const SKILL_FILE_URL =
  'https://github.com/tejus3131/orbit/blob/main/.agents/skills/orbit/SKILL.md';

export const SKILL_INSTALLS: { label: string; command: string }[] = [
  { label: 'For every project on this computer', command: `npx skills add ${SKILL_SOURCE} -g` },
  {
    label: 'For one project, in its folder',
    command: `npx skills add ${SKILL_SOURCE} -p`,
  },
  {
    label: 'Later, to update it (-p for one project)',
    command: 'npx skills update orbit -g',
  },
];

/** A starting point people copy into their agent's own instructions file. */
export const AGENT_RULES = `## Working on Orbit

Use the orbit skill for anything on our Orbit board.

- Board: <board name>, in the <workspace name> workspace.
- Your work: open cards assigned to me in "To do", highest priority first.
- When you start, move the card to "In progress". One card at a time.
- When you finish, comment what you did and how you checked it, then move
  the card to "In review". I resolve cards, not you.
- When you are stuck or need a decision, mention me in a comment on the
  card and take the next one.
- Ask me first before: <for example, releasing, spending money, deleting
  anything, inviting people, changing who can see a board>.`;

/** The error catalogue as agents meet it (#120): a refusal from Orbit's
 *  own checks is typed — `Error: ORB_<CODE> — <the specific reason>` — so harnesses can
 *  key on the code; the text after the dash says what actually happened.
 *  The full contract: docs/standards/errors.md. */
export const ERROR_CODES: { code: string; meaning: string; action: string }[] = [
  {
    code: 'ORB_NOT_FOUND',
    meaning: 'The row does not exist for this caller — deleted already, or never visible.',
    action: 'Re-read the latest state; retrying the same call fails again.',
  },
  {
    code: 'ORB_FORBIDDEN',
    meaning: "Your human's role cannot do this — an owners/admins gate or a delegation refusal.",
    action: 'Surface it to them; no connection setting widens a role.',
  },
  {
    code: 'ORB_OUT_OF_SCOPE',
    meaning:
      "Outside this connection's workspace scope — the token's boundary, not your human's permissions.",
    action: "Ask them to widen the connection's workspaces on the connections page.",
  },
  {
    code: 'ORB_READ_ONLY',
    meaning: 'View-only access to the board (check your_access before planning writes).',
    action: 'Ask for edit access; reads and card comments still work.',
  },
  {
    code: 'ORB_CONFLICT',
    meaning: 'The change collides with existing state.',
    action: 'Re-read, adjust, and retry once.',
  },
  {
    code: 'ORB_VALIDATION',
    meaning: 'The request itself is malformed — a bad cursor, a bad enum, an unknown op.',
    action: 'Fix the arguments; retrying unchanged fails the same way.',
  },
  {
    code: 'ORB_RATE_LIMITED',
    meaning: 'Too many requests — the only error that clears on its own.',
    action: 'Wait a moment, then retry.',
  },
  {
    code: 'ORB_PRECONDITION',
    meaning: 'A state to change first — a list that still has open cards, a resolved card.',
    action: 'Do what the reason describes, then retry.',
  },
];
