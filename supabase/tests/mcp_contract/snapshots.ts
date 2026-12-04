// tools/list snapshots per permission set (card #156 acceptance #2).
// The edge function DELIVERS only the tools a connection may run, in
// TOOLS registry order; these arrays pin that surface per token shape.
// Any change here or in the registry fails the suite until this file is
// updated in the same PR — that is the review gate for permission-set
// changes.
import { ALL_TOOLS } from './cases.ts';

/** Token name in harness `tokens` → expected delivered tool names. */
export const SNAPSHOTS: Record<string, string[]> = {
  // Unscoped legacy connection: the full registry, registry order.
  all: ALL_TOOLS,
  // Per-workspace consent shape: only the granted ops survive, in
  // registry order regardless of bucket order.
  wsLimited: ['get_board', 'create_card', 'get_me'],
  // Account-only connection: just the '*' bucket's tools.
  accountOnly: ['get_me', 'update_me'],
  // Empty account bucket: the connection sees nothing.
  none: [],
  // Legacy flat allowlist []: grants nothing.
  legacyEmpty: [],
};

/** Light per-tool shape contract for every delivered tool entry. */
export function assertToolEntryWellFormed(tool: Record<string, unknown>): string | null {
  if (typeof tool.name !== 'string' || tool.name.length === 0) return 'tool.name missing';
  if (typeof tool.description !== 'string' || tool.description.length === 0) {
    return `${tool.name}: description missing`;
  }
  const schema = tool.inputSchema as Record<string, unknown> | undefined;
  if (!schema || schema.type !== 'object')
    return `${tool.name}: inputSchema must be an object schema`;
  return null;
}
