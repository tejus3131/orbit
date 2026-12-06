// The rt v2 spike usage page's live numbers panel (card #133) — the
// eight readouts the RFC's pass/fail rows map onto, polled from the
// spike's metrics store. Extracted from the route so the route stays
// wiring (card #137's file-size rule).
import { For, Show, createSignal, onSettled } from 'solid-js';

import { flushSpikeTelemetry, spikeNumbers, type RtSpikeNumbers } from '../../lib/rt/metrics';

function pct(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? null;
}

export function SpikeNumbers() {
  const [numbers, setNumbers] = createSignal<RtSpikeNumbers | null>(null);
  onSettled(() => {
    const poll = setInterval(() => setNumbers({ ...spikeNumbers() }), 500);
    const pagehide = () => flushSpikeTelemetry();
    addEventListener('pagehide', pagehide);
    // The cleanup is RETURNED, not registered with onCleanup — inside
    // onSettled that call is forbidden and would throw mid-settle.
    return () => {
      clearInterval(poll);
      removeEventListener('pagehide', pagehide);
    };
  });
  const n = () => numbers();
  const fmt = (value: number | null) => (value === null ? '—' : String(value));
  return (
    <section class="grid grid-cols-2 gap-orb-3 text-orb-sm md:grid-cols-4">
      <Stat label="Topics joined" value={fmt(n()?.joins ?? null)} />
      <Stat
        label="Join p50 / p95 (ms)"
        value={`${fmt(pct(n()?.joinMs ?? [], 0.5))} / ${fmt(pct(n()?.joinMs ?? [], 0.95))}`}
      />
      <Stat label="Events received" value={fmt(n()?.events ?? null)} />
      <Stat label="Snapshots fetched" value={fmt(n()?.snapshots ?? null)} />
      <Stat label="Payload bytes" value={fmt(n()?.bytes ?? null)} />
      <Stat label="Decode misses" value={fmt(n()?.decodeMisses ?? null)} />
      <Stat
        label="Latency p50 / p95 (ms)"
        value={`${fmt(pct(n()?.latencies ?? [], 0.5))} / ${fmt(pct(n()?.latencies ?? [], 0.95))}`}
      />
      <Stat
        label="Fold p50 / p95 (ms)"
        value={`${fmt(pct(n()?.foldMs ?? [], 0.5))} / ${fmt(pct(n()?.foldMs ?? [], 0.95))}`}
      />
      <Show when={n()}>
        <div class="col-span-2 text-orb-xs text-orb-text-3 md:col-span-4">
          <For each={Object.entries(eventVsSnapshot(n()!))}>
            {([label, value]) => (
              <span class="mr-orb-4">
                {label}: {value}
              </span>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}

/** The events-vs-snapshots honesty meter: the v2 path must keep snapshots
 *  rare (initial + rare resyncs) while events carry the changes. */
function eventVsSnapshot(n: RtSpikeNumbers): [string, string][] {
  return [
    ['events : snapshots', `${n.events} : ${n.snapshots}`],
    ['events/s (since start)', n.events > 0 ? String(n.events) : '0'],
  ];
}

function Stat(props: { label: string; value: string }) {
  return (
    <div class="rounded-orb-md border border-orb-line bg-orb-bg-1 p-orb-3">
      <div class="text-orb-xs uppercase tracking-wider text-orb-text-3">{props.label}</div>
      <div class="mt-orb-1 font-mono text-orb-md">{props.value}</div>
    </div>
  );
}
