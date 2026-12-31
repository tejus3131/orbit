// Once an hour, while Orbit is in use, the database's own numbers go to PostHog:
// totals, activity, size, slow queries and how the scheduled jobs went (0173).
// It rides on a request because nothing else in Orbit runs on a clock and can
// reach PostHog. The database decides whose turn it is, so many servers asking
// at once still send one.
import { deliver, type ServerEvent } from './events';
import { createSupabaseServiceClient } from './supabase';

type Numbers = Record<string, unknown>;
export type Snapshot = {
  totals: Numbers;
  last_24h: Numbers;
  database: Numbers;
  tables: Numbers[];
  jobs: Numbers[];
  queries: Numbers[];
  workspaces: Numbers[];
};

const ASK_EVERY_MS = 10 * 60_000;
let askedAt = 0;

export function snapshotEvents(snapshot: Snapshot): ServerEvent[] {
  const { changes_by_kind: kinds, ...day } = snapshot.last_24h;
  const each = (event: string, rows: Numbers[]): ServerEvent[] =>
    rows.map((properties) => ({ event, properties }));
  const named = (prefix: string, values: Numbers): Numbers =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [`${prefix}_${key}`, value]));
  return [
    {
      event: 'system_snapshot',
      properties: {
        ...named('total', snapshot.totals),
        ...named('day', day),
        ...named('db', snapshot.database),
        changes_by_kind: kinds,
      },
    },
    ...each('db_table_size', snapshot.tables),
    ...each('db_job', snapshot.jobs),
    ...each('db_query', snapshot.queries),
    ...each('workspace_snapshot', snapshot.workspaces),
  ];
}

/** Call after answering a request. Never throws. */
export async function maybeSnapshot(now = Date.now()): Promise<void> {
  if (now - askedAt < ASK_EVERY_MS) return;
  askedAt = now;
  try {
    const { data } = await createSupabaseServiceClient().rpc('take_system_snapshot');
    // Waited for: the hour's turn is used up now, so this must not be cut off.
    if (data) await deliver(snapshotEvents(data as unknown as Snapshot));
  } catch {
    // The next request in ten minutes asks again.
  }
}
