// The page's one check of topic versions (ADR-0030 A4: the version row is the
// truth, a rotate notice only a hint). A page holds several consumers of
// versioned topics, and each used to ask on its own clock: with a few tabs
// open that was the busiest request of the database. Here they share one
// clock and one request.
//
// A hidden tab asks less often, but never stops. The data topics could wait:
// the triggers publish to the current version only. Presence and the relay
// cannot: browsers send those to each other, so a tab that stays on an old
// topic stays visible to the person whose removal rotated it.

/** Every consumer is asked at once, so the shared read below is one request.
 *  As often as the fastest of them used to ask. */
export const TOPIC_BEAT_MS = 20_000;
/** The longest a removed person may share a topic with a hidden tab. */
export const HIDDEN_TOPIC_BEAT_MS = 60_000;

const polls = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let lastBeat = 0;

const beat = (): void => {
  lastBeat = Date.now();
  schedule();
  for (const poll of polls) poll();
};
// Counted from the last beat, so switching tabs neither delays a check nor
// adds one; a return after a longer absence is due at once.
const schedule = (): void => {
  clearTimeout(timer);
  const every = document.visibilityState === 'hidden' ? HIDDEN_TOPIC_BEAT_MS : TOPIC_BEAT_MS;
  timer = setTimeout(beat, Math.max(0, lastBeat + every - Date.now()));
};

/** Ask with the page's beat until the returned function is called. */
export function onTopicBeat(poll: () => void): () => void {
  // A render on the server builds these consumers too, and keeps nothing live.
  if (typeof document === 'undefined') return () => {};
  if (polls.size === 0) {
    // The joins of a new page have just read their versions.
    lastBeat = Date.now();
    document.addEventListener('visibilitychange', schedule);
    schedule();
  }
  polls.add(poll);
  return () => {
    if (!polls.delete(poll) || polls.size > 0) return;
    document.removeEventListener('visibilitychange', schedule);
    clearTimeout(timer);
  };
}

type VersionRow = { scope: string; scope_id: string; version: unknown };
type VersionQuery = PromiseLike<{ data: unknown; error?: unknown }> & {
  in: (column: string, values: string[]) => VersionQuery;
};

const asked = new WeakMap<object, { keys: Set<string>; answer: Promise<Map<string, number>> }>();

const fetchVersions = async (client: object, keys: string[]): Promise<Map<string, number>> => {
  const pairs = keys.map((key) => key.split(':') as [string, string]);
  const table = (client as { from: (table: string) => { select: (c: string) => VersionQuery } })
    .from('realtime_topic_versions')
    .select('scope,scope_id,version');
  const { data, error } = await table
    .in('scope', [...new Set(pairs.map(([scope]) => scope))])
    .in('scope_id', [...new Set(pairs.map(([, id]) => id))]);
  if (error) throw error;
  const versions = new Map<string, number>();
  for (const row of (data as VersionRow[] | null) ?? []) {
    // A bigint arrives as a JSON number, or as a string past 2^53.
    const version = Number(row.version);
    if (Number.isFinite(version)) versions.set(`${row.scope}:${row.scope_id}`, version);
  }
  return versions;
};

/** The versions of these topics (`board:<id>`, `presence:<id>`, …), read under
 *  RLS. A topic without a visible row is absent; a failed read rejects.
 *  Questions asked in the same moment share one request. */
export function readTopicVersions(client: object, keys: string[]): Promise<Map<string, number>> {
  let ask = asked.get(client);
  if (!ask) {
    const all = new Set<string>();
    const answer = Promise.resolve().then(() => {
      asked.delete(client);
      return fetchVersions(client, [...all]);
    });
    ask = { keys: all, answer };
    asked.set(client, ask);
  }
  for (const key of keys) ask.keys.add(key);
  return ask.answer;
}
