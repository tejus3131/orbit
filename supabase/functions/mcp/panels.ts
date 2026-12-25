// Panels: a page an AI app shows beside a tool's answer (the MCP Apps
// extension, spec 2026-01-26). An app draws the panel every time a tool that
// names one is called, so only show_panel does: an agent that reads fifty
// cards must not put fifty boxes in front of its human.
import { PANEL_HTML } from './panel-page.ts';
import type { ToolDef } from './tools/shared.ts';

/** The extension's name, as client and server announce it. */
export const PANELS = 'io.modelcontextprotocol/ui';
const PAGE = 'ui://orbit/panel';
/** Apps keep a page by its address, some for as long as they are connected, so
 *  another page needs another address. Not a secret: any short hash does. */
export const PANEL = `${PAGE}/${[...PANEL_HTML].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36)}`;

const MIME = 'text/html;profile=mcp-app';

type Args = Record<string, unknown>;
type Read = { op: string; grant: string; args: Args };

/** What each view reads, and the id it needs. An app without panels gets the
 *  same answer as text, so a view is always one of the reads agents have. */
const VIEWS: Record<string, { needs?: 'board_id' | 'card_id' | 'workspace_id'; read: (args: Args) => Read }> = {
  boards: { read: () => ({ op: 'list_boards', grant: 'list_boards', args: { limit: 100 } }) },
  board: {
    needs: 'board_id',
    read: ({ board_id }) => ({ op: 'get_board', grant: 'get_board', args: { board_id } }),
  },
  card: {
    needs: 'card_id',
    read: ({ card_id }) => ({ op: 'get_card', grant: 'get_cards', args: { card_id } }),
  },
  my_work: {
    read: () => ({ op: 'search', grant: 'search', args: { type: 'card', assignee: 'me', limit: 50 } }),
  },
  waiting: { read: () => ({ op: 'list_waiting_cards', grant: 'get_cards', args: {} }) },
  people: {
    needs: 'workspace_id',
    read: ({ workspace_id }) => ({
      op: 'list_workspace_members',
      grant: 'list_workspace_members',
      args: { workspace_id, limit: 200 },
    }),
  },
};

export const VIEW_NAMES = Object.keys(VIEWS);

/** What a view needs beside its read. Roles and removals are never done from a
 *  panel: it opens Orbit's own people page with the question on it, and the
 *  person answers there, signed in. The link alone changes nothing. */
export const panelExtra = (args: Args, origin: string, me: string) =>
  args.view === 'people' ? { workspace_id: args.workspace_id, people_url: `${origin}/w/${args.workspace_id}/people`, me } : {};

/** The read behind a view, or what is missing, in words. */
export function panelRead(args: Args): Read | string {
  const view = VIEWS[String(args.view)];
  if (view.needs && !args[view.needs]) return `${view.needs} is required for the view ${args.view}`;
  return view.read(args);
}

/** What a click may do, by the name of the tool that does it for an agent.
 *  Answering has none: only a person answers. */
export const CLICKS = [
  'create_card',
  'update_card',
  'move_card',
  'resolve_card',
  'unresolve_card',
  'add_comment',
  'set_card_status',
  'answer_question',
];

const ANSWER = {
  type: 'object',
  properties: {
    card_id: { type: 'string', format: 'uuid' },
    question_id: { type: 'string', format: 'uuid' },
    answer: { type: 'string', maxLength: 2000 },
  },
  required: ['card_id', 'question_id', 'answer'],
};

/** The work behind a click. Null: the panel only asks for its first code. */
export function clickOf(args: Args, find: (name: string) => ToolDef | undefined) {
  if (!args.code) return null;
  const name = String(args.action);
  if (name === 'answer_question') return { op: 'answer_card_question', grant: 'get_cards', schema: ANSWER };
  const tool = find(name)!;
  return { op: tool.op, grant: tool.grant ?? tool.op, schema: tool.inputSchema };
}

/** Where a result carries the panel's next code. Apps keep `_meta` from the
 *  agent; the text of an answer they do not. */
export const CODE_KEY = 'orbit/panel-code';
/** Where the person lets their clicks count as theirs. */
export const SETTINGS_KEY = 'orbit/settings';

export const panelList = () => [
  { uri: PANEL, name: 'Orbit', description: 'Boards, cards and work, to look at and change.', mimeType: MIME },
];

/** The page at this address, or null. An app that still asks for an older one
 *  gets today's. */
export const readPanel = (uri: string) =>
  uri === PAGE || uri.startsWith(`${PAGE}/`) ? [{ uri, mimeType: MIME, text: PANEL_HTML, _meta: { ui: { prefersBorder: true } } }] : null;
