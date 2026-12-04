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
  ...notificationsTools,
];
