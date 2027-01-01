// The telemetry sink — the observability contract's client half
// (docs/runbooks/observability.md, the event taxonomy; behavior events per
// docs/product/data-playbook.md's stable core). One posthog-js instance, shared
// with the flag runtime, initialized ONCE with the privacy posture:
//
//   * local dev sends nothing (import.meta.env.DEV guard — no SDK at all);
//   * every event carries app_environment (preview | production) as a
//     super property — the one-project environment split (docs/runbooks/posthog.md);
//   * autocapture is ON for the friction signals (dead clicks read as
//     rates per element) but text-free and attribute-free: the element
//     chain says WHERE, never WHAT was on it (mask_all_text,
//     mask_all_element_attributes);
//   * replays mask every text node and every attribute — a recording
//     shows structure and interaction, never content. Sampling (10%)
//     and the URL/exception triggers are the project's remote config;
//   * who a visit belongs to, recordings and cookies wait for a yes
//     (lib/tracking-choice.ts, ADR-0038). Before it, events are only
//     counted.
//
// High-frequency paths (perf marks, cache reads) never send per-sample:
// the sink aggregates minute buckets and flushes one counter per
// (label, minute) — the 1M event budget is a design constraint.
// Card #138: posthog-js is no longer a static import — statically it
// landed in the shared entry chunk (~150 KiB gzip of the ~185 KiB
// cache chunk) and shipped with EVERY route's first load. It now rides
// a dynamic import that fires on idle (requestIdleCallback, 3 s cap),
// so the browser never parses it on the critical path. The capture
// pipeline is unchanged — the WHERE/WHEN of the script load is all
// that moved. Until the SDK lands, telemetryRuntime() hands out a
// buffered proxy: calls queue in order (bounded) and replay once the
// real instance exists, so no capture, flag-lifecycle or sink call is
// lost or reordered by the deferral.
import { isServer } from '@solidjs/web';
import { env } from 'virtual:solid-env/client';

import type { FlagClient } from './flags/client';
import type { ErrorCode } from './errors/catalogue';
import { stackFrames } from './errors/sanitize';
import { setLogSink } from './logger';
import type { NotificationRow } from './notifications';
import { setPerfSink } from './perf';
import { onTrackingChoice, readTrackingChoice } from './tracking-choice';

/** The posthog-js surface this app uses (flags lifecycle + capture). */
export type TelemetryRuntime = FlagClient & {
  capture(event: string, properties?: Record<string, unknown>): void;
  /** Super properties: attached to every subsequent event. */
  register(properties: Record<string, unknown>): void;
};

let instance: TelemetryRuntime | null = null;
let testRuntime: TelemetryRuntime | null = null;
/** The real posthog-js instance once the idle import resolved (null
 *  until then, and forever when the import fails — offline, blocked). */
let sdk: TelemetryRuntime | null = null;
/** Ordered calls made before the SDK landed; replayed on arrival. */
const buffered: Array<[keyof TelemetryRuntime, unknown[]]> = [];
/** Bounded so a permanently failed load can't grow without limit. */
const BUFFER_CAP = 200;

function dispatch(method: keyof TelemetryRuntime, args: unknown[]): void {
  if (sdk) {
    (sdk[method] as (...a: unknown[]) => void)(...args);
    return;
  }
  if (buffered.length < BUFFER_CAP) buffered.push([method, args]);
}

/** The buffered stand-in: same surface, calls replayed on SDK arrival. */
function bufferedRuntime(): TelemetryRuntime {
  return {
    identify: (id, person) => dispatch('identify', [id, person]),
    reset: () => dispatch('reset', []),
    setPersonPropertiesForFlags: (properties) =>
      dispatch('setPersonPropertiesForFlags', [properties]),
    resetPersonPropertiesForFlags: () => dispatch('resetPersonPropertiesForFlags', []),
    reloadFeatureFlags: () => dispatch('reloadFeatureFlags', []),
    capture: (event, properties) => dispatch('capture', [event, properties]),
    register: (properties) => dispatch('register', [properties]),
  };
}

/** Kick the idle dynamic import once per load (idempotent). A failed
 *  import (offline, blocked) discards the buffer and leaves the proxy
 *  a quiet sink — telemetry stays best-effort, never app-loading. */
function loadPosthogOnIdle(key: string): void {
  const kick = () => {
    import('./telemetry-sdk')
      .then((m) => {
        const loaded = m.startSdk(key, readTrackingChoice());
        onTrackingChoice(loaded.setChoice);
        sdk = loaded;
        for (const [method, args] of buffered.splice(0)) {
          (loaded[method] as (...a: unknown[]) => void)(...args);
        }
      })
      .catch(() => {
        buffered.length = 0;
      });
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(kick, { timeout: 3000 });
  } else {
    setTimeout(kick, 0);
  }
}

/** Whether this page can send anything at all. */
export function trackingAvailable(): boolean {
  if (testRuntime) return true;
  return !isServer && !import.meta.env.DEV && Boolean(env.VITE_POSTHOG_KEY);
}

/** The single posthog-js instance, or null where telemetry has no client
 *  runtime: SSR, local dev, or a build without the public env values.
 *  In a real browser build this is never null after first touch — the
 *  buffered proxy stands in until the idle import lands. */
export function telemetryRuntime(): TelemetryRuntime | null {
  if (testRuntime) return testRuntime;
  if (!trackingAvailable()) return null;
  if (!instance) {
    instance = bufferedRuntime();
    loadPosthogOnIdle(env.VITE_POSTHOG_KEY!);
  }
  return instance;
}

// ── typed capture: the taxonomy is the ONLY set of event names ────────
// Each function owns its property schema; a new property needs a line in
// docs/runbooks/observability.md (or data-playbook.md for behavior events).

/** A message/comment length bucket — bounded, never a raw length. */
export function messageLengthBucket(length: number): string {
  if (length <= 40) return 'short';
  if (length <= 280) return 'medium';
  if (length <= 2000) return 'long';
  return 'huge';
}

export function captureCardCreated(input: {
  boardId: string;
  hasDescription: boolean;
  hasDueDate: boolean;
}): void {
  telemetryRuntime()?.capture('card_created', {
    board_id: input.boardId,
    has_description: input.hasDescription,
    has_due_date: input.hasDueDate,
  });
}

export function captureCardCompleted(input: { boardId: string }): void {
  telemetryRuntime()?.capture('card_completed', {
    board_id: input.boardId,
    // The pre-redesign surface does not track list-entry times; the
    // redesign's list work fills this in (the schema ships now).
    time_in_list_hours: null,
  });
}

/** A message on its way: how long it is, whether it answers one, its files. */
export type Sent = { length: number; reply: boolean; files: number };

export function captureChatMessageSent(input: { boardId: string } & Sent): void {
  telemetryRuntime()?.capture('chat_message_sent', {
    board_id: input.boardId,
    message_length_bucket: messageLengthBucket(input.length),
    reply: input.reply,
    files: input.files,
  });
}

export function captureCommentCreated(input: { boardId: string } & Sent): void {
  telemetryRuntime()?.capture('comment_created', {
    board_id: input.boardId,
    message_length_bucket: messageLengthBucket(input.length),
    reply: input.reply,
    files: input.files,
  });
}

export function captureTeammateInvited(input: { channel: 'email' | 'link' }): void {
  telemetryRuntime()?.capture('teammate_invited', {
    board_id: null,
    channel: input.channel,
  });
}

export type FileKind = 'image' | 'video' | 'audio' | 'pdf' | 'other';

/** What the menu at the pointer is about, and how it was opened. */
export type MenuPlace = 'card' | 'message' | 'comment' | 'link' | 'row' | 'page';
export type MenuWay = 'right_click' | 'hold' | 'button' | 'click';

/** What people do, by name. Values are choices from a list, counts and yes or
 *  no: never what was typed (docs/runbooks/observability.md). */
type Behavior = {
  user_signed_up: Record<string, never>;
  /** Their answer, where it was asked, and nothing about who. */
  tracking_answered: { answer: 'yes' | 'no'; place: string };
  signed_in_with_passkey: { how: 'button' | 'autofill' };
  welcome_done: { first: boolean; seconds: number; invited: boolean };
  setting_changed: { setting: string; value: string | boolean | null };
  filter_used: { on: 'board' | 'search'; kinds: string };
  search_done: {
    filters: string;
    has_words: boolean;
    results: number;
    offline: boolean;
    ms: number;
  };
  conversation_message_sent: { kind: 'dm' | 'channel'; reply: boolean; files: number };
  file_added: {
    place: 'card' | 'comment' | 'board_chat' | 'conversation';
    kind: FileKind;
    ok: boolean;
  };
  file_opened: { kind: FileKind };
  /** `message`: the link in the text. `shared_message`: "Open in …" under it. */
  link_opened: { kind: 'message' | 'shared_message' | 'web_preview' };
  link_copied: { of: 'page' | 'message' | 'file' };
  menu_used: { on: MenuPlace; item: string; how: MenuWay };
  conversation_opened: { kind: 'dm' | 'channel'; how: 'new' };
  command_run: { command: string; how: 'keys' | 'palette' };
  undo_used: Record<string, never>;
  card_form_closed: { sent: boolean; had_text: boolean; seconds: number };
  push_opened: Record<string, never>;
};

export function track<Name extends keyof Behavior>(event: Name, properties: Behavior[Name]): void {
  telemetryRuntime()?.capture(event, properties);
}

/** A command's name without the workspace or board it is for. */
export function commandName(id: string): string {
  return id.replace(/\.?[0-9a-f]{8}-[0-9a-f-]{27}$/i, '');
}

/** Warnings and errors the app caught and lived with, a few per page load. */
const LOG_CAP = 20;
let logsLeft = LOG_CAP;

/** board_created — activation's first moment: a board exists. Fires at
 *  the create op's echo retirement. `is_from_template` is false today
 *  (no templates exist) and ships so the schema stays stable. */
export function captureBoardCreated(input: { boardId: string; isFromTemplate: boolean }): void {
  telemetryRuntime()?.capture('board_created', {
    board_id: input.boardId,
    is_from_template: input.isFromTemplate,
  });
}

/** card_moved — the core loop's pulse: a card changed lists. Fires at
 *  the user's move op's echo retirement; the heals a degenerate drop
 *  re-spreads are the same drag's mechanics and never count. */
export function captureCardMoved(input: {
  boardId: string;
  listFrom: string | null;
  listTo: string | null;
}): void {
  telemetryRuntime()?.capture('card_moved', {
    board_id: input.boardId,
    list_from: input.listFrom,
    list_to: input.listTo,
  });
}

/** tag_applied — a card edit applied at least one tag the card didn't
 *  have. `kind` is the surface it happened on ('card' — the drawer's
 *  tag input — today), bounded for future surfaces. */
export function captureTagApplied(input: { kind: string; boardId: string }): void {
  telemetryRuntime()?.capture('tag_applied', {
    kind: input.kind,
    board_id: input.boardId,
  });
}

/** notification_clicked — an inbox row or a toast was clicked through.
 *  `kind` is the notification row's kind; `ms_since_created` is click
 *  time minus the row's server timestamp, floored at 0 (a fast client
 *  clock must never read as a negative wait). OS-level push clicks are
 *  not counted: the service worker hands the page a URL only. */
export function captureNotificationClicked(input: {
  kind: NotificationRow['kind'];
  createdAt: string;
}): void {
  telemetryRuntime()?.capture('notification_clicked', {
    kind: input.kind,
    ms_since_created: Math.max(0, Math.round(Date.now() - new Date(input.createdAt).getTime())),
  });
}

/** invite_accepted — the multiplayer loop closed: the invite was used.
 *  `board_id` is null (invites are workspace-scoped, like
 *  teammate_invited); `channel` is null here — the send channel is the
 *  inviter's fact, unknowable at acceptance, so the schema slot ships
 *  empty rather than guessed. `days_since_invite` comes from the invite
 *  row server-side (null when unreadable). */
export function captureInviteAccepted(input: { daysSinceInvite: number | null }): void {
  telemetryRuntime()?.capture('invite_accepted', {
    board_id: null,
    channel: null,
    days_since_invite: input.daysSinceInvite,
  });
}

/** install_choice — the PWA install affordance's decision (the plan's
 *  install UX deliverable). `accepted` is the prompt's userChoice;
 *  `dismissed` is the card's "Not now". */
export function captureInstallChoice(accepted: boolean, dismissed = false): void {
  telemetryRuntime()?.capture('install_choice', {
    accepted,
    dismissed,
  });
}

/** dashboard_empty_shown — the dashboard's "no boards in this workspace"
 * message painted: the create-first-board activation moment. The render
 * gate (#234) only opens it on a resolved stream, so this firing always
 * means a genuinely empty workspace — J0's journeys hold that gate. */
export function captureDashboardEmptyShown(): void {
  telemetryRuntime()?.capture('dashboard_empty_shown');
}

/** mutation_echo — the outbox budget's reality check. Emitted by the sync
 *  engine at echo retirement (ok) and failure/stale (ok: false). */
export function captureMutationEcho(input: {
  kind: string;
  ms: number;
  ok: boolean;
  remote: boolean;
}): void {
  telemetryRuntime()?.capture('mutation_echo', {
    op_kind: input.kind,
    ms: Math.round(input.ms),
    ok: input.ok,
    remote: input.remote,
  });
}

/** op_failed — a local op failed and reverted (#121). Properties are the
 *  op KIND and the catalogue CODE only: the summary and the server's
 *  message are user content (card titles, text) and never travel. */
export function captureOpFailed(input: { kind: string; code: ErrorCode | null }): void {
  telemetryRuntime()?.capture('op_failed', {
    op_kind: input.kind,
    error_code: input.code,
  });
}

/** sync_resync — rare by definition; a spike means a one-row change is
 *  falling off the fold (the canonical test, caught in prod). */
export function captureSyncResync(input: { trigger: string; ms: number }): void {
  telemetryRuntime()?.capture('sync_resync', {
    trigger: input.trigger,
    ms: Math.round(input.ms),
  });
}

/** sync_ingest_malformed — the store's ingest boundary met a snapshot
 *  shape the server never sends (null, or one missing its `board` /
 *  `cards`). #231: such a shape once threw inside the engine's merge
 *  effect — uncaught, the reactive system halted and the snapshot never
 *  landed, with no signal anywhere. The boundary now skips the shape and
 *  reports it: any occurrence is a wire or hydration bug to fix, never
 *  a shape to expect, so even one event is a bug report. */
export function captureSyncIngestMalformed(input: {
  shape: 'null' | 'no_board' | 'no_cards' | 'no_boards';
}): void {
  telemetryRuntime()?.capture('sync_ingest_malformed', { shape: input.shape });
}

/** The release tag error events carry: the deploy tag CI bakes at build
 * (VITE_RELEASE — the same label GitHub releases use), or 'dev' for a
 * build without one (card #122's fallback). The global super property
 * stays null in that case; errors need the label even off the tagged
 * builds, so a report never reads as "unknown release". */
export function errorRelease(): string {
  return env.VITE_RELEASE ?? 'dev';
}

/** The $exception event properties — the JS web SDK's ErrorTracking
 * shape (posthog-js's `$exception_list` entry: type, mechanism,
 * stacktrace.frames), with ONE deliberate deviation, card #122's whole
 * point: the message NEVER travels, so the entry has no `value` and the
 * event has no `$exception_message`. PostHog groups on type + frames;
 * the allowlisted custom properties (route, code, error id, …) are what
 * the dashboard tiles, alerts and the replay trigger filter on. The
 * explicit `release` is errorRelease() — the 'dev' fallback covers
 * builds without the CI tag, where the super property is null. */
function exceptionProperties(input: {
  name: string;
  stack: string | null;
  handled: boolean;
  mechanismType: 'generic' | 'onerror' | 'onunhandledrejection';
  custom: Record<string, unknown>;
}): Record<string, unknown> {
  const frames = stackFrames(input.stack);
  return {
    $exception_list: [
      {
        type: input.name,
        ...(frames ? { stacktrace: { type: 'raw', frames } } : {}),
        mechanism: {
          handled: input.handled,
          type: input.mechanismType,
          synthetic: false,
          exception_id: 0,
        },
      },
    ],
    $exception_level: 'error',
    ...input.custom,
    release: errorRelease(),
  };
}

/** ui_error — an error boundary caught something (card #118, reported
 * through lib/errors/report.ts since #122): one event per caught
 * error, from the panel/route/app boundary that rendered the fallback.
 * The `error_id` is the SAME id the fallback shows the user (the
 * support handle), so a user report and the telemetry line up.
 *
 * The event is PostHog's `$exception` (the sanitized reporter's shape —
 * see exceptionProperties): a boundary catch is the handled mechanism
 * ('generic', handled: true). The custom allowlist — name, catalogue
 * code, route pattern, release, error id — is the contract; never the
 * message, a title, or an email. */
export function captureUiError(input: {
  panel: string;
  route: string;
  code: string;
  errorId: string;
  name: string;
  stack: string | null;
}): void {
  telemetryRuntime()?.capture(
    '$exception',
    exceptionProperties({
      name: input.name,
      stack: input.stack,
      handled: true,
      mechanismType: 'generic',
      custom: {
        panel: input.panel,
        route: input.route,
        code: input.code,
        error_id: input.errorId,
      },
    }),
  );
}

/** client_error — an error NO boundary caught (card #122): an unhandled
 * window error or rejection, reported by the sinks
 * startUnhandledErrorReporting installs. The same $exception shape as
 * ui_error with the unhandled mechanism (handled: false, the SDK's
 * 'onerror'/'onunhandledrejection' types), plus the `source`; the
 * message never travels. */
export function captureClientError(input: {
  source: 'window' | 'rejection';
  route: string;
  code: ErrorCode | null;
  name: string;
  errorId: string;
  stack: string | null;
}): void {
  telemetryRuntime()?.capture(
    '$exception',
    exceptionProperties({
      name: input.name,
      stack: input.stack,
      handled: false,
      mechanismType: input.source === 'window' ? 'onerror' : 'onunhandledrejection',
      custom: {
        source: input.source,
        route: input.route,
        code: input.code,
        error_id: input.errorId,
      },
    }),
  );
}

// ── the auth state (a page_open property) ──────────────────────────────

let authState: (() => boolean) | null = null;

/** FlagSync registers the app's identity accessor — page_open/panel_open
 *  buckets stamp the auth state at flush time. */
export function setAuthStateForTelemetry(state: () => boolean): void {
  authState = state;
}

// ── minute buckets: perf marks + cache counters ────────────────────────

/** The open-path marks that flow to PostHog (the revalidate marks stay
 *  local — the perf panel is their surface). */
const MARK_EVENTS: Record<string, { event: 'page_open' | 'panel_open'; name: string }> = {
  'dashboard-open': { event: 'page_open', name: 'dashboard' },
  'board-open': { event: 'page_open', name: 'board' },
  'ws-detail-open': { event: 'page_open', name: 'ws-detail' },
  'board-chat-open': { event: 'panel_open', name: 'board-chat' },
  'card-timeline-open': { event: 'panel_open', name: 'card-timeline' },
  'card-comments-open': { event: 'panel_open', name: 'card-comments' },
  'notif-card-open': { event: 'panel_open', name: 'card-from-notification' },
  'board-refresh': { event: 'panel_open', name: 'board-refresh' },
};

/** The share of app loads whose mark buckets flow to PostHog. Minute
 *  aggregation is the primary volume control (one event per
 *  label·minute·warm at most — docs/runbooks/observability.md rule 1);
 *  this sampler is the dial for user-count scale: at N active users the
 *  worst case is N × 6 labels × active minutes × 2 (warm/cold), and the
 *  1M/mo free-tier allowance is the ceiling. 1.0 today (solo-scale —
 *  the estimate is in observability.md); lower it before the estimate
 *  approaches the allowance, not after. */
const MARK_SAMPLE_RATE = 1;

/** A deterministic seam over the sampling decision (the unit test's
 *  handle on the rate): true = this app load's marks are batched and
 *  flushed; false = they stay local (the ?perf=1 panel still works). */
export function shouldSampleMarks(random: () => number = Math.random): boolean {
  return random() < MARK_SAMPLE_RATE;
}

/** Mark samples split by the open's source: warm = painted from the
 *  cache, cold = fetched. The budgets differ by an order of magnitude
 *  (≤100 ms vs ≤1.5 s p95), so the split rides every bucket. */
type MarkBucket = { minute: number; warm: number[]; cold: number[] };
const markBuckets = new Map<string, MarkBucket>();
const cacheBuckets = new Map<string, { minute: number; hits: number; misses: number }>();

function minuteOf(at: number): number {
  return Math.floor(at / 60_000);
}

function onPerfSample(label: string, duration: number, at: number, warm?: boolean): void {
  const mapped = MARK_EVENTS[label];
  if (!mapped) return; // revalidate marks and friends stay local
  const minute = minuteOf(at);
  const bucket = markBuckets.get(label);
  if (bucket && bucket.minute === minute) {
    (warm ? bucket.warm : bucket.cold).push(duration);
  } else {
    markBuckets.set(label, {
      minute,
      warm: warm ? [duration] : [],
      cold: warm ? [] : [duration],
    });
  }
}

/** cache_hit/cache_miss — one counter per (entity type, minute), never
 *  per read (taxonomy rule). Called from cache.ts on every get. The
 *  buckets are client-only shared state: cacheGet also runs server-side
 *  (the cached streams' SSR pass), and a server-side Map that never
 *  flushes would leak — so the server is a no-op here. */
export function telemetryCacheAccess(key: string, hit: boolean, at: number): void {
  if (isServer) return;
  const type = key.split(':')[0] ?? 'unknown';
  const minute = minuteOf(at);
  const bucket = cacheBuckets.get(type);
  if (bucket && bucket.minute === minute) {
    if (hit) bucket.hits += 1;
    else bucket.misses += 1;
  } else {
    cacheBuckets.set(type, { minute, hits: hit ? 1 : 0, misses: hit ? 0 : 1 });
  }
}

function quantile(sorted: number[], q: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1);
  return Math.round(sorted[index] ?? 0);
}

/** Flush every completed minute bucket as one event each — one per
 *  (label, minute, warm/cold side) with samples, never per sample. */
function flushBuckets(leaving = false): void {
  const runtime = telemetryRuntime();
  if (!runtime) return;
  const authed = authState?.() ?? false;
  // On the way out the minute still filling goes too, or a short visit would
  // never count.
  const now = leaving ? Infinity : minuteOf(Date.now());
  for (const [label, bucket] of markBuckets) {
    if (bucket.minute >= now) continue; // still filling
    const mapped = MARK_EVENTS[label]!;
    for (const warm of [true, false] as const) {
      const samples = warm ? bucket.warm : bucket.cold;
      if (samples.length === 0) continue;
      const sorted = [...samples].sort((a, b) => a - b);
      runtime.capture(mapped.event, {
        [mapped.event === 'page_open' ? 'route' : 'panel']: mapped.name,
        authed,
        warm,
        p50_ms: quantile(sorted, 0.5),
        p95_ms: quantile(sorted, 0.95),
        count: sorted.length,
      });
    }
    markBuckets.delete(label);
  }
  // Cache counters are many and tell little one visit at a time.
  if (leaving) return;
  for (const [type, bucket] of cacheBuckets) {
    if (bucket.minute >= now) continue;
    if (bucket.hits > 0) runtime.capture('cache_hit', { entity_type: type, count: bucket.hits });
    if (bucket.misses > 0) {
      runtime.capture('cache_miss', { entity_type: type, count: bucket.misses });
    }
    cacheBuckets.delete(type);
  }
}

const lastWords = new Set<() => void>();
const sayLastWords = () => {
  for (const run of lastWords) run();
};
const onHide = () => {
  if (document.visibilityState === 'hidden') sayLastWords();
};

/** Call when the page is hidden or left, in time for what it captures to be
 *  sent. Leaving fires `pagehide` first, when posthog-js sends its last batch.
 *  One listener serves everyone, set by the first caller before the SDK loads,
 *  so callers that come after the SDK are in time too. Switching tabs or
 *  closing the app on a phone may only change the visibility. */
export function onLeaving(run: () => void): () => void {
  if (lastWords.size === 0) {
    addEventListener('pagehide', sayLastWords, { capture: true });
    document.addEventListener('visibilitychange', onHide);
  }
  lastWords.add(run);
  return () => {
    lastWords.delete(run);
    if (lastWords.size > 0) return;
    removeEventListener('pagehide', sayLastWords, { capture: true });
    document.removeEventListener('visibilitychange', onHide);
  };
}

// ── wiring ──────────────────────────────────────────────────────────────

/**
 * Wire the client sinks — called once per app load (FlagSync's settle):
 * perf samples flow into minute buckets, and the flusher runs on a
 * quiet interval. The mark sink itself is sampled per load
 * (shouldSampleMarks — the free-tier dial); an unsampled load keeps its
 * marks local (the panel still works) while cache counters keep
 * flowing. Returns the teardown for its caller (FlagSync) to own.
 * No-op without a telemetry runtime (dev, SSR).
 */
export function startTelemetry(): (() => void) | null {
  if (isServer) return null;
  if (!telemetryRuntime()) return null;
  if (shouldSampleMarks()) {
    setPerfSink((label, duration, at, warm) => onPerfSample(label, duration, at, warm));
  }
  logsLeft = LOG_CAP;
  setLogSink((level, scope, reason, fields) => {
    if (logsLeft <= 0) return;
    logsLeft -= 1;
    telemetryRuntime()?.capture('client_log', { level, scope, reason, ...fields });
  });
  const timer = setInterval(() => flushBuckets(), 60_000);
  const stopLeaving = onLeaving(() => flushBuckets(true));
  return () => {
    clearInterval(timer);
    stopLeaving();
    setLogSink(null);
    setPerfSink(null);
  };
}

// ── test seams ───────────────────────────────────────────────────────────

/** Drive the sink deterministically: a fake runtime + manual flush. */
export function setTelemetryRuntimeForTests(runtime: TelemetryRuntime | null): void {
  testRuntime = runtime;
}

/** Test-only: flush buckets now (ignores the minute boundary). */
export function __flushTelemetryForTests(): void {
  flushBuckets();
}

/** Test-only: observe perf samples as the real sink would. */
export function __onPerfSampleForTests(
  label: string,
  duration: number,
  at: number,
  warm?: boolean,
): void {
  onPerfSample(label, duration, at, warm);
}
