// The spike's measurement recorder (card #133) — the numbers the usage
// page reads while a ?rt=1 session runs, and the minute-bucketed PostHog
// capture of the RFC's rt_event_latency / rt_join_ms (the observability
// taxonomy's naming scheme; docs/runbooks/observability.md). Module-level
// and client-only by construction: only the spike source and the usage
// page import it, and both only run behind the flag.
//
// Every number is a REAL measurement the RFC's pass/fail rows need:
// joins (row 1/4 — client-side; the project usage page holds the
// project-wide count), event latency (row 2), message volume + payload
// bytes (row 3), and the fold/paint delta (what the canonical test feels
// like on the v2 path).
import { telemetryRuntime } from '../telemetry';

export type RtSpikeNumbers = {
  /** Private channels joined (board + workspace topics). */
  joins: number;
  /** Join durations, ms (row 4's p95 ≤ 2 s gate). */
  joinMs: number[];
  /** Broadcast payloads received (any entity, known or not — row 3). */
  events: number;
  /** Snapshots fetched over the wire (initial + every resync degrade). */
  snapshots: number;
  /** Sum of decoded payload bytes (row 3's volume check). */
  bytes: number;
  /** Payloads that failed to decode as the RFC envelope. */
  decodeMisses: number;
  /** Driver write → matching event handler, ms (row 2's p50/p95). */
  latencies: number[];
  /** Event batch arrival → folded snapshot yield, ms (the paint delta). */
  foldMs: number[];
};

const CAP = 500;

const numbers: RtSpikeNumbers = emptyNumbers();

function emptyNumbers(): RtSpikeNumbers {
  return {
    joins: 0,
    joinMs: [],
    events: 0,
    snapshots: 0,
    bytes: 0,
    decodeMisses: 0,
    latencies: [],
    foldMs: [],
  };
}

function push(bounded: number[], ms: number): void {
  bounded.push(ms);
  if (bounded.length > CAP) bounded.shift();
}

export function recordJoin(ms: number): void {
  numbers.joins += 1;
  push(numbers.joinMs, Math.round(ms));
}

export function recordEvent(bytes: number): void {
  numbers.events += 1;
  numbers.bytes += bytes;
}

export function recordSnapshot(): void {
  numbers.snapshots += 1;
}

export function recordDecodeMiss(): void {
  numbers.decodeMisses += 1;
}

export function recordLatency(ms: number): void {
  push(numbers.latencies, Math.round(ms));
}

export function recordFold(ms: number): void {
  push(numbers.foldMs, Math.round(ms));
}

/** The last card-event arrival per card id — the latency driver matches
 *  its writes against these (capped, like every sample store here). */
const lastCardEventAt = new Map<string, number>();

export function spikeLastCardEventAt(cardId: string, at: number): void {
  lastCardEventAt.set(cardId, at);
  if (lastCardEventAt.size > 512) {
    const oldest = lastCardEventAt.keys().next().value;
    if (oldest !== undefined) lastCardEventAt.delete(oldest);
  }
}

/** The driver polls this: when did a card event for this id last land? */
export function cardEventArrivedAt(cardId: string): number | undefined {
  return lastCardEventAt.get(cardId);
}

/** The usage page reads this (through a Solid signal it polls). */
export function spikeNumbers(): RtSpikeNumbers {
  return numbers;
}

/** Start a fresh measurement session (the usage page's Start button). */
export function resetSpikeNumbers(): void {
  for (const key of Object.keys(numbers) as (keyof RtSpikeNumbers)[]) {
    const value = numbers[key];
    if (Array.isArray(value)) value.length = 0;
    else (numbers[key] as number) = 0;
  }
  lastCardEventAt.clear();
}

// ── minute-bucketed PostHog capture (the taxonomy's rule 1: never per
// sample; one event per label·minute) ──────────────────────────────────

type Bucket = { minute: number; samples: number[] };
const latencyBuckets = new Map<string, Bucket>();
const joinBuckets = new Map<string, Bucket>();

function bucketOf(map: Map<string, Bucket>, label: string, at: number, ms: number): void {
  const minute = Math.floor(at / 60_000);
  const bucket = map.get(label);
  if (bucket && bucket.minute === minute) bucket.samples.push(ms);
  else map.set(label, { minute, samples: [ms] });
}

function quantile(sorted: number[], q: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return Math.round(sorted[index] ?? 0);
}

/** rt_event_latency — the mutating server fn's send → the handler (ms).
 *  Sampled per event, flushed per minute by the usage page's interval. */
export function sampleEventLatency(ms: number, at = Date.now()): void {
  bucketOf(latencyBuckets, 'rt-event', at, Math.round(ms));
}

/** rt_join_ms — a private topic join, subscribe call → SUBSCRIBED. */
export function sampleJoinMs(ms: number, at = Date.now()): void {
  bucketOf(joinBuckets, 'rt-join', at, Math.round(ms));
}

/** Flush every completed minute bucket as one event each. Called on the
 *  usage page's interval + pagehide. No-op without a telemetry runtime
 *  (local dev sends nothing — the same posture as the app's sink). */
export function flushSpikeTelemetry(): void {
  const runtime = telemetryRuntime();
  if (!runtime) return;
  const now = Math.floor(Date.now() / 60_000);
  for (const [label, bucket] of latencyBuckets) {
    if (bucket.minute >= now || bucket.samples.length === 0) continue;
    const sorted = [...bucket.samples].sort((a, b) => a - b);
    runtime.capture('rt_event_latency', {
      topic: label,
      p50_ms: quantile(sorted, 0.5),
      p95_ms: quantile(sorted, 0.95),
      count: sorted.length,
    });
    latencyBuckets.delete(label);
  }
  for (const [label, bucket] of joinBuckets) {
    if (bucket.minute >= now || bucket.samples.length === 0) continue;
    const sorted = [...bucket.samples].sort((a, b) => a - b);
    runtime.capture('rt_join_ms', {
      topic: label,
      p50_ms: quantile(sorted, 0.5),
      p95_ms: quantile(sorted, 0.95),
      count: sorted.length,
    });
    joinBuckets.delete(label);
  }
}
