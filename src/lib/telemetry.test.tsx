// Telemetry sink tests — the taxonomy's property schemas and the
// minute-bucket discipline: high-frequency paths (perf marks, cache
// reads) aggregate, flush once per (label/type, minute), and never send
// per-sample. Behavior events fire once per durable action (the engine
// contract) with bounded, no-PII properties.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  __flushTelemetryForTests,
  __onPerfSampleForTests,
  captureBoardCreated,
  captureCardCompleted,
  captureCardCreated,
  captureCardMoved,
  captureChatMessageSent,
  captureInviteAccepted,
  captureMutationEcho,
  captureNotificationClicked,
  captureSyncResync,
  captureTagApplied,
  captureTeammateInvited,
  messageLengthBucket,
  setAuthStateForTelemetry,
  setTelemetryRuntimeForTests,
  shouldSampleMarks,
  startTelemetry,
  telemetryCacheAccess,
  type TelemetryRuntime,
} from './telemetry';
import { fileKind } from './file-refs';
import { menuItemName } from './menu-item-name';
import { perfEnd, perfStart } from './perf';
import { createRoot, flush } from 'solid-js';
import { createEngine, type OpSpec } from './sync';

// ── the fake runtime: capture is the observable ───────────────────────

type Captured = { event: string; properties: Record<string, unknown> };

function fakeRuntime(): { runtime: TelemetryRuntime; captured: Captured[] } {
  const captured: Captured[] = [];
  return {
    captured,
    runtime: {
      identify: () => {},
      reset: () => {},
      setPersonPropertiesForFlags: () => {},
      resetPersonPropertiesForFlags: () => {},
      reloadFeatureFlags: () => {},
      capture: (event, properties) => captured.push({ event, properties: properties ?? {} }),
      register: () => {},
    },
  };
}

beforeEach(() => {
  setTelemetryRuntimeForTests(null);
});

afterEach(() => {
  setTelemetryRuntimeForTests(null);
  setAuthStateForTelemetry(() => false);
});

// ── behavior events: exact property schemas ────────────────────────────

describe('behavior events', () => {
  it('card_created carries the creation shape (no PII)', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureCardCreated({ boardId: 'b1', hasDescription: false, hasDueDate: false });
    expect(captured).toEqual([
      {
        event: 'card_created',
        properties: { board_id: 'b1', has_description: false, has_due_date: false },
      },
    ]);
  });

  it('card_completed ships the schema with time_in_list pending the redesign', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureCardCompleted({ boardId: 'b1' });
    expect(captured[0]).toEqual({
      event: 'card_completed',
      properties: { board_id: 'b1', time_in_list_hours: null },
    });
  });

  it('chat_message_sent buckets lengths — never a raw length', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureChatMessageSent({ boardId: 'b1', length: 10, reply: true, files: 2 });
    captureChatMessageSent({ boardId: 'b1', length: 500, reply: true, files: 2 });
    captureChatMessageSent({ boardId: 'b1', length: 5000, reply: true, files: 2 });
    expect(captured.map((c) => c.properties.message_length_bucket)).toEqual([
      'short',
      'long',
      'huge',
    ]);
    expect(captured[0].properties).toMatchObject({ board_id: 'b1', reply: true, files: 2 });
  });

  it('sends a fixed menu line by name, and never a name somebody wrote', () => {
    expect(menuItemName('Copy link')).toBe('Copy link');
    expect(menuItemName('Stack under “Secret plan”')).toBe('other');
  });

  it('names a kind of file, never the file', () => {
    expect(['image/png', 'application/pdf', 'video/mp4', 'text/x', ''].map(fileKind)).toEqual([
      'image',
      'pdf',
      'video',
      'other',
      'other',
    ]);
  });

  it('teammate_invited records the delivering channel', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureTeammateInvited({ channel: 'link' });
    expect(captured[0]).toEqual({
      event: 'teammate_invited',
      properties: { board_id: null, channel: 'link' },
    });
  });

  it('board_created carries the activation shape', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureBoardCreated({ boardId: 'b1', isFromTemplate: false });
    expect(captured).toEqual([
      {
        event: 'board_created',
        properties: { board_id: 'b1', is_from_template: false },
      },
    ]);
  });

  it('card_moved carries the lists, never the card or its title', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureCardMoved({ boardId: 'b1', listFrom: 'l1', listTo: 'l2' });
    expect(captured).toEqual([
      {
        event: 'card_moved',
        properties: { board_id: 'b1', list_from: 'l1', list_to: 'l2' },
      },
    ]);
  });

  it('tag_applied carries the surface kind and the board only', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureTagApplied({ kind: 'card', boardId: 'b1' });
    expect(captured).toEqual([
      {
        event: 'tag_applied',
        properties: { kind: 'card', board_id: 'b1' },
      },
    ]);
  });

  it('notification_clicked measures the wait from the row’s server timestamp', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureNotificationClicked({
      kind: 'mention',
      createdAt: new Date(Date.now() - 5_000).toISOString(),
    });
    expect(captured[0].event).toBe('notification_clicked');
    expect(captured[0].properties.kind).toBe('mention');
    expect(captured[0].properties.ms_since_created).toBeGreaterThanOrEqual(4_900);
    expect(captured[0].properties.ms_since_created).toBeLessThanOrEqual(6_000);
  });

  it('notification_clicked never reads a slow server clock as a negative wait', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureNotificationClicked({
      kind: 'chat',
      createdAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(captured[0].properties.ms_since_created).toBe(0);
  });

  it('invite_accepted closes the loop with the slots acceptance can know', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureInviteAccepted({ daysSinceInvite: 3 });
    expect(captured).toEqual([
      {
        event: 'invite_accepted',
        properties: { board_id: null, channel: null, days_since_invite: 3 },
      },
    ]);
    captureInviteAccepted({ daysSinceInvite: null });
    expect(captured[1].properties.days_since_invite).toBeNull();
  });

  it('captures nothing without a runtime (local dev / SSR)', () => {
    expect(() =>
      captureCardCreated({ boardId: 'b1', hasDescription: false, hasDueDate: false }),
    ).not.toThrow();
  });
});

describe('messageLengthBucket', () => {
  it('has stable, ordered boundaries', () => {
    expect(messageLengthBucket(0)).toBe('short');
    expect(messageLengthBucket(40)).toBe('short');
    expect(messageLengthBucket(41)).toBe('medium');
    expect(messageLengthBucket(280)).toBe('medium');
    expect(messageLengthBucket(281)).toBe('long');
    expect(messageLengthBucket(2000)).toBe('long');
    expect(messageLengthBucket(2001)).toBe('huge');
  });
});

// ── system events ───────────────────────────────────────────────────────

describe('mutation_echo and sync_resync', () => {
  it('mutation_echo carries the outbox budget shape', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureMutationEcho({ kind: 'move-card', ms: 123.4, ok: true, remote: false });
    expect(captured[0]).toEqual({
      event: 'mutation_echo',
      properties: { op_kind: 'move-card', ms: 123, ok: true, remote: false },
    });
  });

  it('sync_resync carries the trigger and duration', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    captureSyncResync({ trigger: 'periodic', ms: 640 });
    expect(captured[0]).toEqual({
      event: 'sync_resync',
      properties: { trigger: 'periodic', ms: 640 },
    });
  });
});

// ── the minute buckets ─────────────────────────────────────────────────

describe('mark buckets (page_open / panel_open)', () => {
  it('maps the dashboard open to page_open:dashboard (card #125: every open path)', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const at = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
    __onPerfSampleForTests('dashboard-open', 40, at, true);
    __flushTelemetryForTests();
    expect(captured).toHaveLength(1);
    expect(captured[0]!.event).toBe('page_open');
    expect(captured[0]!.properties).toEqual({
      route: 'dashboard',
      authed: false,
      warm: true,
      p50_ms: 40,
      p95_ms: 40,
      count: 1,
    });
  });

  it('flushes ONE event per mapped label with p50/p95 and the auth state', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    setAuthStateForTelemetry(() => true);
    const minute = Math.floor(Date.now() / 60_000) - 1; // a completed bucket
    for (let i = 1; i <= 10; i++) __onPerfSampleForTests('board-open', i * 10, minute * 60_000);
    __flushTelemetryForTests();
    expect(captured).toHaveLength(1);
    const event = captured[0]!;
    expect(event.event).toBe('page_open');
    expect(event.properties).toEqual({
      route: 'board',
      authed: true,
      warm: false,
      p50_ms: 50,
      p95_ms: 100,
      count: 10,
    });
  });

  it('splits warm and cold opens — one event per side, never mixed', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const at = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
    for (let i = 1; i <= 8; i++) __onPerfSampleForTests('board-open', i * 10, at, i <= 4);
    __flushTelemetryForTests();
    expect(captured).toHaveLength(2);
    const warm = captured.find((c) => c.properties.warm === true)!;
    const cold = captured.find((c) => c.properties.warm === false)!;
    expect(warm.properties).toEqual({
      route: 'board',
      authed: false,
      warm: true,
      p50_ms: 20,
      p95_ms: 40,
      count: 4,
    });
    expect(cold.properties).toEqual({
      route: 'board',
      authed: false,
      warm: false,
      p50_ms: 60,
      p95_ms: 80,
      count: 4,
    });
  });

  it('aggregates each mapped label separately and ignores revalidate marks', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const at = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
    __onPerfSampleForTests('board-chat-open', 30, at);
    __onPerfSampleForTests('card-comments-open', 40, at);
    __onPerfSampleForTests('board-revalidate', 999, at); // stays local
    __flushTelemetryForTests();
    expect(captured.map((c) => c.event)).toEqual(['panel_open', 'panel_open']);
    expect(new Set(captured.map((c) => c.properties.panel))).toEqual(
      new Set(['board-chat', 'card-comments']),
    );
  });

  it('keeps a bucket with only warm samples to one event', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const at = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
    __onPerfSampleForTests('board-open', 12, at, true);
    __onPerfSampleForTests('board-open', 14, at, true);
    __flushTelemetryForTests();
    expect(captured).toHaveLength(1);
    expect(captured[0]!.properties).toMatchObject({ warm: true, count: 2 });
  });
});

describe('shouldSampleMarks (the free-tier dial)', () => {
  it('samples below the rate, skips at or above it', () => {
    expect(shouldSampleMarks(() => 0.999)).toBe(true);
    expect(shouldSampleMarks(() => 1)).toBe(false); // 1 < 1 is false
    expect(shouldSampleMarks(() => 0)).toBe(true);
  });
});

describe('cache counters (cache_hit / cache_miss)', () => {
  it('counts per (type, minute) — never per read', () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const at = (Math.floor(Date.now() / 60_000) - 1) * 60_000;
    telemetryCacheAccess('board-chat:c1', true, at);
    telemetryCacheAccess('board-chat:c2', true, at);
    telemetryCacheAccess('board-chat:c1', false, at);
    telemetryCacheAccess('card-comments:c1', true, at);
    __flushTelemetryForTests();
    const events = captured.map((c) => [c.event, c.properties] as const);
    expect(events).toContainEqual(['cache_hit', { entity_type: 'board-chat', count: 2 }]);
    expect(events).toContainEqual(['cache_miss', { entity_type: 'board-chat', count: 1 }]);
    expect(events).toContainEqual(['cache_hit', { entity_type: 'card-comments', count: 1 }]);
    expect(events).toHaveLength(3);
  });
});

describe('startTelemetry', () => {
  it('is a no-op without a runtime (dev, SSR)', () => {
    expect(startTelemetry()).toBeNull();
  });

  it('wires the perf sink through the real record path — teardown unwires it', () => {
    vi.useFakeTimers();
    let teardown: (() => void) | null = null;
    try {
      const { runtime, captured } = fakeRuntime();
      setTelemetryRuntimeForTests(runtime);
      teardown = startTelemetry();
      expect(teardown).not.toBeNull();
      // The REAL record() call an open path makes — the wired sink (not
      // a test seam) must receive it and land it in the buckets.
      perfEnd('board-open', perfStart('board-open')!);
      vi.advanceTimersByTime(61_000); // the bucket completes
      __flushTelemetryForTests();
      expect(captured).toHaveLength(1);
      expect(captured[0]!.event).toBe('page_open');
      // Teardown removes the sink: samples after it never reach PostHog.
      teardown!();
      teardown = null;
      perfEnd('board-open', perfStart('board-open')!);
      vi.advanceTimersByTime(61_000);
      __flushTelemetryForTests();
      expect(captured).toHaveLength(1);
    } finally {
      teardown?.();
      vi.useRealTimers();
    }
  });
});

// ── the engine contract: behavior telemetry fires at echo retirement ──

describe('the sync engine telemetry contract', () => {
  type S = { value: string; count: number };

  /** The engine's effects need an owner, and its streams need the
   *  suite's push-driven shape (the sync tests' harness). */
  const harness = () => {
    const queue: S[] = [];
    let wake: (() => void) | undefined;
    const push = (next: S) => {
      queue.push(next);
      if (wake) {
        const w = wake;
        wake = undefined;
        w();
      }
    };
    async function* fakeStream(): AsyncGenerator<S> {
      let current: S = { value: '', count: 0 };
      while (true) {
        yield current;
        if (queue.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const next = queue.shift();
        if (next) current = next;
      }
    }
    let engine!: ReturnType<typeof createEngine<S>>;
    const dispose = createRoot((d) => {
      engine = createEngine<S>({
        empty: { value: '', count: 0 },
        streamSource: () => fakeStream(),
        key: () => 'test',
        clone: (snapshot) => ({ ...snapshot }),
        merge: (draft, durable) => {
          draft.value = durable.value;
        },
      });
      return d;
    });
    return { engine, dispose, push };
  };

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  };

  it('fires the spec telemetry ONCE when the author op echoes durable', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { engine, dispose, push } = harness();
    const spec: OpSpec<S> = {
      kind: 'test-op',
      // The retire pass keys off guarded entities — every real op guards
      // or temp-ids what it touches.
      guards: ['value'],
      apply: (draft) => {
        draft.value = 'next';
      },
      send: () => Promise.resolve(),
      echo: (durable) => durable.value === 'next',
      telemetry: () =>
        captureCardCreated({ boardId: 'b1', hasDescription: false, hasDueDate: false }),
    };
    await settle();
    engine.mutate(spec);
    push({ value: 'next', count: 0 });
    await settle();
    expect(captured.filter((c) => c.event === 'card_created')).toHaveLength(1);
    const echoes = captured.filter((c) => c.event === 'mutation_echo');
    expect(echoes).toHaveLength(1);
    expect(echoes[0]!.properties).toEqual(
      expect.objectContaining({ op_kind: 'test-op', ok: true, remote: false }),
    );
    expect(engine.ops()).toHaveLength(0); // retired — the source of "once"
    dispose();
  });

  it('never fires telemetry for a failed op — the action did not happen', async () => {
    const { runtime, captured } = fakeRuntime();
    setTelemetryRuntimeForTests(runtime);
    const { engine, dispose } = harness();
    const spec: OpSpec<S> = {
      kind: 'test-op',
      guards: ['value'],
      apply: (draft) => {
        draft.value = 'next';
      },
      send: () => Promise.reject(new Error('nope')),
      echo: () => false,
      telemetry: () =>
        captureCardCreated({ boardId: 'b1', hasDescription: false, hasDueDate: false }),
    };
    await settle();
    engine.mutate(spec);
    await settle();
    expect(captured.filter((c) => c.event === 'card_created')).toHaveLength(0);
    const echoes = captured.filter((c) => c.event === 'mutation_echo');
    expect(echoes).toHaveLength(1);
    expect(echoes[0]!.properties).toEqual(
      expect.objectContaining({ op_kind: 'test-op', ok: false }),
    );
    dispose();
  });
});
