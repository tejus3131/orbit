// The transport's in-memory counters (card #133's measurement recorder,
// kept by #296 after the ?rt=1 spike and its usage page were removed):
// joins, join durations, message volume, payload bytes, snapshot fetches,
// decode misses and the fold delta. Module-level and client-only by
// construction; the transport and the board source write them, the tests
// read them. Nothing here sends telemetry.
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

export function recordFold(ms: number): void {
  push(numbers.foldMs, Math.round(ms));
}

/** The current counters (tests read them). */
export function spikeNumbers(): RtSpikeNumbers {
  return numbers;
}

/** Start a fresh measurement session (tests reset between cases). */
export function resetSpikeNumbers(): void {
  for (const key of Object.keys(numbers) as (keyof RtSpikeNumbers)[]) {
    const value = numbers[key];
    if (Array.isArray(value)) value.length = 0;
    else (numbers[key] as number) = 0;
  }
}
