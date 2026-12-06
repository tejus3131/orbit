// The rt v2 SPIKE's usage page (card #133) — the acceptance instrument
// the maintainer runs on preview (RFC § Performance budget). A playground
// route (env-gated like the rest of /playground, ADR-17's amendment):
// it joins the board + workspace topics as a v2 viewer would, runs the
// mutation driver through the real write path, and shows the spike's
// live numbers (rt-spike-numbers.tsx) — realtime connections held, events
// received vs snapshots fetched, payload bytes, and the driver's
// write→event latencies. The v2 joins themselves still require the ?rt=1
// spike flag (requirement: with the flag OFF nothing new ever runs).
import type { RouteDefinition } from '@solidjs/router';
import { For, Show, createSignal, onCleanup, onSettled } from 'solid-js';

import { updateCard, type BoardSnapshot } from '../../lib/boards';
import { rtSpikeEnabled } from '../../lib/rt/gate';
import {
  cardEventArrivedAt,
  recordLatency,
  resetSpikeNumbers,
  sampleEventLatency,
} from '../../lib/rt/metrics';
import { rtBoardSource } from '../../lib/rt/source';
import { playgroundPreload } from './guard';
import { SpikeNumbers } from './rt-spike-numbers';
import { PlaygroundHeading, PlaygroundShell } from './shell';

export const route = {
  preload: playgroundPreload,
} satisfies RouteDefinition;

const LATENCY_WAIT_MS = 5_000;

export default function RtSpikePage() {
  // null = not read yet (the SSR value). The gate is false on the server by
  // design (gate.ts), so the first client render must agree with it or
  // hydration claims the SSR fallback's nodes for the instrument branch and
  // throws (the boundary then paints a status page below the dead markup).
  // Read the real gate only after hydration, in onSettled below.
  const [spikeOn, setSpikeOn] = createSignal<boolean | null>(null);
  const [boardId, setBoardId] = createSignal('');
  const [viewerOn, setViewerOn] = createSignal(false);
  const [snapshot, setSnapshot] = createSignal<BoardSnapshot | null>(null);
  const [cardId, setCardId] = createSignal('');
  const [driverOn, setDriverOn] = createSignal(false);
  const [lastLatency, setLastLatency] = createSignal<number | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  let iterator: AsyncIterator<BoardSnapshot> | null = null;
  let viewerRunning = false;
  let driverTimer: ReturnType<typeof setInterval> | null = null;

  onSettled(() => {
    const stored = localStorage.getItem('rt-spike-board');
    if (stored) setBoardId(stored);
    // The ?rt=1 param the maintainer arrived with persists itself to the
    // session cookie on this read — the page's flag check IS the gate. It
    // runs here, not in render, so hydration starts from the SSR value.
    setSpikeOn(rtSpikeEnabled());
  });

  onCleanup(() => {
    void stopViewer();
    if (driverTimer) clearInterval(driverTimer);
  });

  async function startViewer() {
    const id = boardId().trim();
    if (!id) {
      setError('Enter a board id first.');
      return;
    }
    localStorage.setItem('rt-spike-board', id);
    setError(null);
    resetSpikeNumbers();
    viewerRunning = true;
    setViewerOn(true);
    iterator = rtBoardSource(id)[Symbol.asyncIterator]();
    try {
      while (viewerRunning) {
        const next = await iterator.next();
        if (next.done) break;
        setSnapshot(next.value);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setViewerOn(false);
      iterator = null;
    }
  }

  async function stopViewer() {
    viewerRunning = false;
    stopDriver();
    const it = iterator;
    iterator = null;
    if (it) await it.return?.(undefined);
    setViewerOn(false);
  }

  function stopDriver() {
    if (driverTimer) {
      clearInterval(driverTimer);
      driverTimer = null;
    }
    setDriverOn(false);
  }

  /** One driver write through the real write path: the send's ACK is
   *  t_ack; the matching card event's arrival is the handler time —
   *  rt_event_latency = arrival − ACK (RFC spike row 2). */
  async function driveOnce(title: string): Promise<void> {
    const id = cardId().trim();
    if (!id) return;
    const sentAt = Date.now();
    try {
      await updateCard(id, { title }, crypto.randomUUID());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      stopDriver();
      return;
    }
    const ackAt = Date.now();
    while (Date.now() - ackAt < LATENCY_WAIT_MS) {
      const arrived = cardEventArrivedAt(id);
      if (arrived !== undefined && arrived >= sentAt) {
        const ms = arrived - ackAt;
        recordLatency(ms);
        sampleEventLatency(ms);
        setLastLatency(ms);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    setLastLatency(null); // the event never came — the usage page says so
  }

  function startDriver(ratePerSec: number) {
    if (!cardId().trim()) {
      setError('Pick a card for the driver to mutate.');
      return;
    }
    stopDriver();
    setDriverOn(true);
    const tick = () => void driveOnce(`rt spike ${Date.now() % 10_000}`);
    tick();
    driverTimer = setInterval(tick, Math.max(50, Math.round(1000 / ratePerSec)));
  }

  async function burst(count = 10) {
    if (!cardId().trim()) {
      setError('Pick a card for the burst to mutate.');
      return;
    }
    for (let i = 0; i < count; i++) await driveOnce(`rt burst ${i}`);
  }

  const cards = () => snapshot()?.cards ?? [];

  return (
    <PlaygroundShell>
      <PlaygroundHeading
        title="Realtime transport v2 — spike"
        note="The measurement instrument for card #133 (RFC: typed broadcast events on two private topics per viewer). Open this page with ?rt=1, start a viewer on a board, then drive mutations through the real write path and read the numbers. The database-side triggers are a separate card — until they land, the event counts stay at zero and decode misses show what the wire actually sent."
      />

      <Show
        when={spikeOn() === true}
        fallback={
          <Show
            when={spikeOn() === false}
            fallback={
              <section class="rounded-orb-md border border-orb-line bg-orb-bg-1 p-orb-4 text-orb-sm text-orb-text-3">
                Checking the spike flag…
              </section>
            }
          >
            <section class="rounded-orb-md border border-orb-line bg-orb-bg-1 p-orb-4 text-orb-sm">
              The spike's v2 path is gated by the ?rt=1 flag. Reopen this page as{' '}
              <code>/playground/rt-spike?rt=1</code> (the flag persists for the session), or add{' '}
              <code>?rt=0</code> to turn it off again.
            </section>
          </Show>
        }
      >
        <section class="flex flex-wrap items-end gap-orb-3 rounded-orb-md border border-orb-line bg-orb-bg-1 p-orb-4">
          <label class="flex flex-col gap-orb-1 text-orb-sm">
            <span class="font-semibold">Board id</span>
            <input
              class="w-80 rounded-orb-sm border border-orb-line bg-orb-bg-0 px-orb-2 py-orb-1 font-mono text-orb-xs"
              value={boardId()}
              onInput={(e) => setBoardId(e.currentTarget.value)}
              placeholder="board uuid"
            />
          </label>
          <button
            type="button"
            disabled={viewerOn()}
            onClick={() => void startViewer()}
            class="rounded-orb-sm bg-orb-accent px-orb-3 py-orb-1 text-orb-sm font-medium disabled:opacity-40"
          >
            Start viewer
          </button>
          <button
            type="button"
            disabled={!viewerOn()}
            onClick={() => void stopViewer()}
            class="rounded-orb-sm border border-orb-line px-orb-3 py-orb-1 text-orb-sm disabled:opacity-40"
          >
            Stop
          </button>
          <Show when={viewerOn()}>
            <span class="text-orb-xs text-orb-text-3">viewer running — topics joined</span>
          </Show>
        </section>

        <Show when={error()}>
          <p class="mt-orb-2 text-orb-sm text-orb-danger">{error()}</p>
        </Show>

        <div class="mt-orb-4">
          <SpikeNumbers />
        </div>

        <section class="mt-orb-4 flex flex-wrap items-end gap-orb-3 rounded-orb-md border border-orb-line bg-orb-bg-1 p-orb-4">
          <label class="flex flex-col gap-orb-1 text-orb-sm">
            <span class="font-semibold">Driver card</span>
            <select
              class="w-72 rounded-orb-sm border border-orb-line bg-orb-bg-0 px-orb-2 py-orb-1 font-mono text-orb-xs"
              value={cardId()}
              onChange={(e) => setCardId(e.currentTarget.value)}
              disabled={cards().length === 0}
            >
              <option value="">— pick a card —</option>
              <For each={cards()}>
                {(card) => (
                  <option value={card.id}>
                    {card.title || '(untitled)'} · {card.id.slice(0, 8)}
                  </option>
                )}
              </For>
            </select>
          </label>
          <button
            type="button"
            disabled={!viewerOn() || driverOn()}
            onClick={() => startDriver(2)}
            class="rounded-orb-sm bg-orb-accent px-orb-3 py-orb-1 text-orb-sm font-medium disabled:opacity-40"
          >
            Drive 2/sec
          </button>
          <button
            type="button"
            disabled={!viewerOn() || driverOn()}
            onClick={() => startDriver(10)}
            class="rounded-orb-sm border border-orb-line px-orb-3 py-orb-1 text-orb-sm disabled:opacity-40"
          >
            Drive 10/sec
          </button>
          <button
            type="button"
            disabled={!viewerOn()}
            onClick={() => void burst()}
            class="rounded-orb-sm border border-orb-line px-orb-3 py-orb-1 text-orb-sm disabled:opacity-40"
          >
            Burst ×10
          </button>
          <button
            type="button"
            disabled={!driverOn()}
            onClick={stopDriver}
            class="rounded-orb-sm border border-orb-line px-orb-3 py-orb-1 text-orb-sm disabled:opacity-40"
          >
            Stop driver
          </button>
          <span class="text-orb-xs text-orb-text-3">
            last write→event: {lastLatency() === null ? 'no event seen' : `${lastLatency()} ms`}{' '}
            (ACK→handler)
          </span>
        </section>
      </Show>
    </PlaygroundShell>
  );
}
