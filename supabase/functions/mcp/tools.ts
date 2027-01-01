// The TOOLS registry, assembled from the per-domain slices in ./tools/.
// The concatenation order IS the agent-facing tools/list order — the
// contract suite pins it (supabase/tests/mcp_contract/snapshots.ts)
// pr-intel's tool report diffs it. Add a tool in its domain module (in
// registry order) and keep the assembly below in registry order.
import type { ToolDef } from './tools/shared.ts';
import { boardsTools } from './tools/boards.ts';
import { tagsTools } from './tools/tags.ts';
import { cardsTools } from './tools/cards.ts';
import { searchTools } from './tools/search.ts';
import { accessTools } from './tools/access.ts';
import { accountTools } from './tools/account.ts';
import { teamsTools } from './tools/teams.ts';
import { chatTools } from './tools/chat.ts';
import { conversationsTools } from './tools/conversations.ts';
import { filesTools } from './tools/files.ts';
import { notificationsTools } from './tools/notifications.ts';

export const TOOLS: ToolDef[] = [
  ...boardsTools,
  ...tagsTools,
  ...cardsTools,
  ...searchTools,
  ...accessTools,
  ...accountTools,
  ...teamsTools,
  ...chatTools,
  ...conversationsTools,
  ...filesTools,
  ...notificationsTools,
];

/** Names tools had before. A connection that learnt them keeps working; no
 *  list shows them. The ops, and so what people allowed, never changed. */
const OLD_NAMES: Record<string, string> = {
  delete_board: 'retire_board',
  delete_team: 'deactivate_team',
  resolve_access_request: 'answer_access_request',
  change_board_access: 'set_board_access',
};

export const findTool = (name: string) =>
  TOOLS.find((tool) => tool.name === (Object.hasOwn(OLD_NAMES, name) ? OLD_NAMES[name] : name));

/** What an AI app reads to decide when to ask the person first. */
export const annotationsOf = (tool: ToolDef) => ({
  title: tool.name.charAt(0).toUpperCase() + tool.name.slice(1).replaceAll('_', ' '),
  readOnlyHint: tool.effect === 'reads',
  ...(tool.effect === 'reads' ? {} : { destructiveHint: tool.effect === 'removes' }),
  openWorldHint: false,
});
