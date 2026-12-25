// Panels: a page an AI app shows beside a tool's answer (the MCP Apps
// extension, spec 2026-01-26). An app draws the panel every time a tool that
// names one is called, so only show_panel does: an agent that reads fifty
// cards must not put fifty boxes in front of its human.
import { PANEL_HTML } from './panel-page.ts';

/** The extension's name, as client and server announce it. */
export const PANELS = 'io.modelcontextprotocol/ui';
export const PANEL = 'ui://orbit/panel';

const MIME = 'text/html;profile=mcp-app';

type Args = Record<string, unknown>;
type Read = { op: string; grant: string; args: Args };

/** What each view reads, and the id it needs. An app without panels gets the
 *  same answer as text, so a view is always one of the reads agents have. */
const VIEWS: Record<string, { needs?: 'board_id' | 'card_id'; read: (args: Args) => Read }> = {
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
};

export const VIEW_NAMES = Object.keys(VIEWS);

/** The read behind a view, or what is missing, in words. */
export function panelRead(args: Args): Read | string {
  const view = VIEWS[String(args.view)];
  if (view.needs && !args[view.needs]) return `${view.needs} is required to show a ${args.view}`;
  return view.read(args);
}

export const panelList = () => [
  { uri: PANEL, name: 'Orbit', description: 'Boards, cards and work, to look at and change.', mimeType: MIME },
];

/** The page at this address, or null. */
export const readPanel = (uri: string) =>
  uri === PANEL ? [{ uri, mimeType: MIME, text: PANEL_HTML, _meta: { ui: { prefersBorder: true } } }] : null;
