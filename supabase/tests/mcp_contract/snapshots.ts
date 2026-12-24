// tools/list snapshots (card #156 acceptance #2). Every connection is
// handed the whole registry in TOOLS order, whatever it was granted
// (#354): the grant is checked on each call. Any change here or in the
// registry fails the suite until this file is updated in the same PR.
import { ALL_TOOLS } from './cases.ts';

/** Token name in harness `tokens` → expected tool names. */
export const SNAPSHOTS: Record<string, string[]> = {
  all: ALL_TOOLS,
  wsLimited: ALL_TOOLS,
  accountOnly: ALL_TOOLS,
  none: ALL_TOOLS,
  legacyEmpty: ALL_TOOLS,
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
