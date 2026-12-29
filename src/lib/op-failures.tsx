// The failures tray (#121) — the persistent half of optimistic-write
// failure UX. Toasts live on the page that owns the engine and show the
// fresh, actionable failure; the tray is app-lifetime: a failed write
// stays listed until it is retried, dismissed, or lands, and it survives
// navigation (the engine that owned it is gone by then — the entry goes
// `stale`, which keeps the line but drops the Retry affordance).
//
// The reason line never shows a raw provider/database message
// (docs/standards/errors.md): a catalogue failure shows its human text,
// the engine's own timeout literal is kept, everything else degrades to
// generic copy.
import {
  createContext,
  createEffect,
  createSignal,
  createStore,
  onSettled,
  untrack,
  useContext,
} from 'solid-js';
import type { JSX } from '@solidjs/web';

import { isRetryableCode, type ErrorCode } from './errors/catalogue';
import { OFFLINE_MESSAGE } from './errors/network';
import { AUTH_REQUIRED_MESSAGE } from './auth-required';
import type { PendingOp } from './sync';

/** One unresolved failed write, as the tray lists it. */
export type OpFailure = {
  id: string;
  /** Where the write was attempted — the tray outlives the page. */
  scope: string;
  /** What didn't happen — the op's enqueue-time summary (#121). */
  summary: string;
  /** Why — the catalogue's human text, or safe literal copy. */
  reason: string;
  /** The failure's catalogue code, when the server raised one. */
  code?: ErrorCode;
  /** Whether retry can help: an unknown failure (network, timeout) or
   *  the one retryable code (#120). */
  retryable: boolean;
  /** #251 — the failure is a session refusal: the tray offers Sign in
   *  (a document load with this place as the return path) instead of
   *  a dead-end Retry. */
  signIn: boolean;
  /** #251 — the op was queued durably (the board and dashboard
   *  engines): the kept record re-sends itself after sign-in. False
   *  for online-only ops (the settings drawer, the members page) —
   *  their copy must not promise a re-send. */
  kept: boolean;
  at: number;
  /** The owning engine is gone (its route unmounted): the change was
   *  reverted, and only Dismiss remains. */
  stale: boolean;
};

/** The summary line for a failed op (#121): the enqueue-time summary,
 *  or safe generic copy when the op never got one (a spec without a
 *  `describe` — tests, chat engines). */
export function opSummary(op: { summary?: string }): string {
  return op.summary ?? 'save that change';
}

/** The reason line for a failed op (#121): the catalogue's human text
 *  when the server raised one, the engine's own timeout literal, the
 *  offline literal when the network failed (the engine's error text
 *  already carries the classifier's verdict — lib/errors/network.ts),
 *  or generic copy — never a raw provider/database message. */
export function opReason(op: { error?: string; code?: ErrorCode }, kept = false): string {
  if (op.code) return op.error || 'Something went wrong';
  // #251 — a session refusal is not a generic failure, and what the
  // tray may promise depends on what actually happens to the write:
  // a durably queued record waits and re-sends after the sign-in
  // round trip (the board and dashboard engines); an online-only op
  // (the settings drawer's grants and invites, the members page) was
  // never kept, and promising it would save would be a lie.
  if (op.error === AUTH_REQUIRED_MESSAGE)
    return kept
      ? 'Sign in first — the change will save when you’re back'
      : 'Sign in first — the change was not saved';
  if (op.error === 'Timed out') return 'Timed out — the change was not saved';
  if (op.error === OFFLINE_MESSAGE) return `${OFFLINE_MESSAGE} — the change was not saved`;
  return 'Something went wrong — the change was not saved';
}

/** #251 — the failure is a session refusal (the safe-marked message
 *  survives the wire into the failed op's error text). */
export function authRefused(op: { error?: string; code?: ErrorCode }): boolean {
  return op.error === AUTH_REQUIRED_MESSAGE;
}

/** #251 — retry is for change failures a re-send can fix; a session
 *  refusal can never succeed while signed out — the kept record
 *  re-sends itself after the sign-in round trip, so the tray never
 *  offers a dead-end Retry for one. */
export function retryCanHelp(op: { error?: string; code?: ErrorCode }): boolean {
  return op.error !== AUTH_REQUIRED_MESSAGE && (op.code === undefined || isRetryableCode(op.code));
}

/** The engine surface the tray needs — every engine matches. */
type FailingEngine = {
  failed: () => PendingOp[];
  retry: (opId: string) => void;
  dismiss: (opId: string) => void;
};

/** The tray's API: what the badge reads and what routes wire. */
export type OpFailuresApi = {
  list: () => OpFailure[];
  /** Wire an engine's failures into the tray. Must run inside the
   *  route's reactive owner: unmounting marks its unresolved entries
   *  stale (the tray persists; the Retry affordance does not).
   *  `kept` (#251) tells the truth about the write's fate on a
   *  session refusal: true only when every op this engine authors is
   *  durably queued and re-sent after sign-in. */
  track: (engine: FailingEngine, scope: string, opts?: { kept?: boolean }) => void;
  /** Retry routes to the owning engine; a stale entry has none. */
  retry: (id: string) => void;
  /** Dismiss routes to the owning engine, or just clears a stale line. */
  dismiss: (id: string) => void;
  /** Forget every line — the signed-in user changed, and summaries carry
   *  that user's card and board names. */
  clear: () => void;
  /** The panel's open state — shared, so the sync chip's failed state
   *  can open the tray (#146) instead of a second surface existing. */
  panelOpen: () => boolean;
  /** Open the tray panel (the badge toggles, the chip opens). */
  open: () => void;
  close: () => void;
};

export function createOpFailures(): OpFailuresApi {
  const [store, setStore] = createStore<{ list: OpFailure[] }>({ list: [] });
  // The panel's open state lives HERE, not in the tray component: the
  // sync chip's failed state (#146) opens the same panel the badge does.
  const [panelOpen, setPanelOpen] = createSignal(false);
  const handlers = new Map<string, { retry: () => void; dismiss: () => void }>();

  const remove = (id: string) => {
    handlers.delete(id);
    setStore((draft) => {
      draft.list = draft.list.filter((entry) => entry.id !== id);
    });
  };

  const api: OpFailuresApi = {
    list: () => store.list,
    track: (engine, scope, opts) => {
      // The truth about this engine's writes on a session refusal
      // (#251): only a durably queued op may be promised a re-send.
      const kept = opts?.kept ?? false;
      const seen = new Set<string>();
      createEffect(
        () => engine.failed(),
        (failed) => {
          const live = new Set(failed.map((op) => op.id));
          for (const op of failed) {
            if (seen.has(op.id)) {
              // Still failing — a retry that failed again carries a
              // fresh reason under the same id.
              setStore((draft) => {
                const entry = draft.list.find((f) => f.id === op.id);
                if (entry) {
                  entry.reason = opReason(op, kept);
                  // A retry that fails differently changes what the tray
                  // may offer (#251: a session refusal is not retryable,
                  // and a refusal that began as something else must
                  // grow the Sign in way out).
                  entry.retryable = retryCanHelp(op);
                  entry.signIn = authRefused(op);
                  if (op.code !== undefined) entry.code = op.code;
                  else delete entry.code;
                }
              });
              continue;
            }
            handlers.set(op.id, {
              retry: () => engine.retry(op.id),
              dismiss: () => engine.dismiss(op.id),
            });
            const failure: OpFailure = {
              id: op.id,
              scope,
              summary: opSummary(op),
              reason: opReason(op, kept),
              ...(op.code !== undefined ? { code: op.code } : {}),
              retryable: retryCanHelp(op),
              signIn: authRefused(op),
              kept,
              at: op.at,
              stale: false,
            };
            setStore((draft) => {
              draft.list = [failure, ...draft.list.filter((entry) => entry.id !== op.id)];
            });
          }
          // Off the failed set: retired (success), dismissed, or a
          // retry in flight — either way it stops being an unresolved
          // failure. "Clears on success" and "until retried" are this.
          for (const id of seen) {
            if (!live.has(id)) remove(id);
          }
          seen.clear();
          for (const id of live) seen.add(id);
        },
      );
      // The route unmounted: the engine is gone and the change was
      // reverted with it. The entries stay listed — the tray survives
      // navigation (#121) — but retry has no engine to talk to anymore.
      // Returned from onSettled, because onCleanup may not write to a store.
      onSettled(() => () => {
        for (const id of seen) {
          handlers.delete(id);
          setStore((draft) => {
            const entry = draft.list.find((f) => f.id === id);
            if (entry) entry.stale = true;
          });
        }
      });
    },
    retry: (id) => handlers.get(id)?.retry(),
    dismiss: (id) => {
      const handler = handlers.get(id);
      if (handler) handler.dismiss();
      else remove(id); // stale — nothing to tell, just clear the line
    },
    clear: () => {
      handlers.clear();
      setStore((draft) => {
        draft.list = [];
      });
      setPanelOpen(false);
    },
    panelOpen: () => panelOpen(),
    open: () => setPanelOpen(true),
    close: () => setPanelOpen(false),
  };
  return api;
}

const OpFailuresContext = createContext<OpFailuresApi>();

/** The tray's provider — app chrome. Created per app on the client and
 *  per request on the server, like the entity store (module state
 *  would leak across requests). The app passes its own `api` so it can
 *  clear it when the signed-in user changes. */
export function OpFailuresProvider(props: {
  api?: OpFailuresApi;
  children?: JSX.Element;
}): JSX.Element {
  // Solid 2 contexts take their value as a prop; the store is created
  // once, here when the caller brought none.
  const api = untrack(() => props.api) ?? createOpFailures();
  return <OpFailuresContext value={api}>{props.children}</OpFailuresContext>;
}

/** The tray, for routes (track) and chrome (badge + panel). */
export function useOpFailures(): OpFailuresApi {
  const api = useContext(OpFailuresContext);
  if (!api) throw new Error('useOpFailures: no OpFailuresProvider above this owner');
  return api;
}
