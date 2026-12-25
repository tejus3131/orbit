// What leaves for the agent, without what it can't use (#352): every tool
// result passes here, so a new tool is lean from its first call.

/** Sync bookkeeping and picture links mean nothing to an agent. */
const INTERNAL_FIELDS = new Set(['client_op', 'avatar_url']);

/** Drop internal fields everywhere. A read also drops empty (null) fields:
 *  absent reads the same and costs nothing. A write keeps them, because
 *  "access: null" is its answer, and `next_cursor: null` always stays: it
 *  is how a page says it is the last. */
export function leanResult(op: string, data: unknown): unknown {
  const dropNulls = /^(get|list|search|find)/.test(op);
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key, entry]) =>
            !INTERNAL_FIELDS.has(key) && (entry !== null || !dropNulls || key === 'next_cursor'),
        )
        .map(([key, entry]) => [key, walk(entry)]),
    );
  };
  return walk(data);
}
