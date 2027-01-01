// How live updates are doing on this device: what the counters in metrics.ts
// gained since the last look, a few times an hour and only when something
// happened. Loaded with the analytics SDK, so it weighs nothing on a first load.
import { onLeaving } from '../telemetry';
import { spikeNumbers, type RtSpikeNumbers } from './metrics';

const EVERY_MS = 5 * 60_000;

type Seen = { [K in keyof RtSpikeNumbers]: number };

const totals = (now: RtSpikeNumbers): Seen => ({
  ...now,
  joinMs: now.joinMs.length,
  foldMs: now.foldMs.length,
});

function middleAndWorst(name: string, samples: number[]): Record<string, number> {
  if (samples.length === 0) return {};
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    [`${name}_p50_ms`]: sorted[Math.floor((sorted.length - 1) / 2)]!,
    [`${name}_max_ms`]: sorted[sorted.length - 1]!,
  };
}

const LIST_CAP = 500;
const foldsSince = (before: number, after: number) =>
  after >= LIST_CAP ? after : Math.max(0, after - before);

/** The last `count` of a list that drops its oldest entries when full. */
const newest = (list: number[], count: number) => (count > 0 ? list.slice(-count) : []);

/** What happened since `seen`, or null when nothing did. */
export function healthSince(seen: Seen, now: RtSpikeNumbers): Record<string, number> | null {
  const gained = {
    joins: now.joins - seen.joins,
    updates: now.events - seen.events,
    snapshots: now.snapshots - seen.snapshots,
    bytes: now.bytes - seen.bytes,
    unreadable: now.decodeMisses - seen.decodeMisses,
  };
  if (Object.values(gained).every((count) => count <= 0)) return null;
  return {
    ...gained,
    ...middleAndWorst('join', newest(now.joinMs, gained.joins)),
    // Applied updates have no counter of their own. Once their list is full it
    // stops growing, and then its whole content is the best there is.
    ...middleAndWorst('apply', newest(now.foldMs, foldsSince(seen.foldMs, now.foldMs.length))),
  };
}

export function startRealtimeHealth(send: (properties: Record<string, number>) => void): void {
  let seen = totals(spikeNumbers());
  const look = () => {
    const health = healthSince(seen, spikeNumbers());
    seen = totals(spikeNumbers());
    if (health) send(health);
  };
  setInterval(look, EVERY_MS);
  onLeaving(look);
}
