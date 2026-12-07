// The engine's send path (#137 split): dispatchOp — fire an op or park it
// behind a create still minting its id (#230) — the ACK/timeout handling,
// the transport park (#144), the retryable-failure backoff (#145), the
// manual retry, and the backoff registry's cancel helper. Pure move from
// engine.ts; the bodies are unchanged, the shared engine state arrives
// on the context (engine-context.ts).

import { errorMessage } from '../error-message';
import { errorCodeOf } from '../errors/catalogue';
import { backoffDelayMs, classifyFailure } from '../retry-policy';
import { retiresQuietly } from '../refusal-surface';
import { captureMutationEcho, captureOpFailed } from '../telemetry';
import { ACK_TIMEOUT_MS, ECHO_GRACE_MS, RETRY_SWEEP_MS } from './engine-timings';
import type { SyncContext } from './engine-context';
import type { OpSpec } from './types';

export function createEngineDispatch<S extends object>(
  ctx: SyncContext<S>,
): {
  dispatchOp: (id: string, spec: OpSpec<S>, sweepDelayMs?: number) => void;
  retry: (opId: string) => void;
} {
  /** The durable ids of a spec's awaited temp ids, keyed by those temp
   *  ids. Complete whenever this runs — dispatch parks the op until
   *  every awaited id either resolved or was never provisional. */
  function resolvedArgs(spec: OpSpec<S>): Record<string, string> {
    const resolved: Record<string, string> = {};
    for (const tempId of spec.awaits ?? []) {
      const durableId = ctx.resolvedIds.get(tempId);
      if (durableId) resolved[tempId] = durableId;
    }
    return resolved;
  }

  /** Awaited ids still being minted by a LIVE create — the only ids a
   *  follow-up parks on. An id that is neither resolved nor live was
   *  never provisional (or its create already failed): the op dispatches
   *  immediately and its send passes the id through. */
  function pendingCreates(tempIds: string[]): string[] {
    const live = new Set<string>();
    for (const op of ctx.ops.list) {
      if (op.status !== 'inFlight') continue;
      for (const id of op.tempIds) live.add(id);
    }
    return tempIds.filter((id) => !ctx.resolvedIds.has(id) && live.has(id));
  }

  /** Fire an op — or park it behind the create still minting its id
   *  (#230). ACK/timeout handling never blocks the caller. The sweep arm
   *  after an ACK is ACK_TIMEOUT_MS for a fresh op; a RETRY passes
   *  RETRY_SWEEP_MS (its write may already be durable — see the
   *  constant). */
  function dispatchOp(id: string, spec: OpSpec<S>, sweepDelayMs = ACK_TIMEOUT_MS): void {
    const send = spec.send;
    if (!send) return; // defensive: local ops always carry a send
    if (pendingCreates(spec.awaits ?? []).length > 0) {
      ctx.parked.set(id, spec);
      return;
    }
    // The guard must follow the identity swap: after the create's echo
    // adopts the durable id onto the provisional row, that row answers
    // to the NEW id — hold both shapes until this op retires, or the
    // merge would hand the row to the durable snapshot mid-flight. The
    // durable key keeps its guard's shape (#134): a guard naming the
    // temp id as an entity key (`card:<temp>`) swaps to `card:<durable>`
    // (the store row the op now owns); a raw temp guard swaps raw, as
    // before.
    const swapped = [...(spec.awaits ?? [])]
      .flatMap((tempId) => {
        const durableId = ctx.resolvedIds.get(tempId);
        if (!durableId) return [];
        const shaped = (spec.guards ?? [])
          .filter((guard) => guard === tempId || guard.endsWith(`:${tempId}`))
          .map((guard) =>
            guard === tempId ? durableId : guard.slice(0, guard.length - tempId.length) + durableId,
          );
        return shaped.length > 0 ? shaped : [durableId];
      })
      .filter((guard) => !(spec.guards ?? []).includes(guard));
    if (swapped.length > 0) {
      ctx.setOps((draft) => {
        const op = draft.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') op.guards = [...op.guards, ...swapped];
      });
    }
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      // #144 — a transport-level failure with a durable record behind
      // the op: HOLD it instead of failing. The local apply stays (the
      // edit is still the user's intent, visibly pending), the guard
      // holds, and the outbox drain re-dispatches when connectivity
      // returns. No timeout runs while held (the sweep skips held ops).
      // A SUPERSEDED op never parks — it is no longer in the list, so
      // the newer intent owns the write and the drain must not resurrect
      // the dropped one.
      if (spec.parkOnTransport?.(error) && ctx.ops.list.some((entry) => entry.id === id)) {
        settled = true;
        clearTimeout(timeout);
        ctx.held.add(id);
        return;
      }
      // #145 — classify before failing. A retryable failure (a network
      // blip, a 5xx, a rate limit) of an idempotent write does not
      // fail: the op stays in flight (visibly pending, guard held,
      // local apply kept — no toast, no revert) and re-sends on the
      // backoff schedule, floored at the server's own window when a
      // RATE_LIMITED raise carried one. Everything else — and any
      // failure of a write that is NOT safe to repeat — is terminal
      // and fails the op at once below.
      const verdict = classifyFailure(error);
      if (verdict.retryable && spec.idempotent) {
        const op = ctx.ops.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') {
          settled = true;
          clearTimeout(timeout);
          // Read the count before cancelRetry drops the entry.
          const attempts = (ctx.retrying.get(id)?.attempts ?? 0) + 1;
          ctx.cancelRetry(id);
          const delay = Math.max(backoffDelayMs(attempts), verdict.retryAfterMs ?? 0);
          ctx.retrying.set(id, {
            attempts,
            timer: setTimeout(() => {
              // The op may have left the list while the timer ran
              // (echo retired it, or a newer intent superseded it) —
              // its cleanup already cancelled this timer, but a
              // retired-then-reused id is still guarded here.
              const still = ctx.ops.list.find((entry) => entry.id === id);
              if (!still || still.status !== 'inFlight' || !ctx.specs.get(id)) return;
              // The sweep ages an op from its latest send: a long backoff
              // must not make the attempt that lands look stale at once.
              ctx.setOps((draft) => {
                const entry = draft.list.find((item) => item.id === id);
                if (entry) entry.at = Date.now();
              });
              dispatchOp(id, spec, RETRY_SWEEP_MS);
            }, delay),
          });
          return;
        }
      }
      settled = true;
      // No longer waiting to retry: a manual retry() must work again.
      ctx.cancelRetry(id);
      const message = errorMessage(error);
      // The catalogue code when the server raised one (#120) — the toast
      // keys its hint and retry offer on it.
      const code = errorCodeOf(error) ?? undefined;
      // The failed mutation_echo — a failed write is a budget sample too.
      const failed = ctx.ops.list.find((entry) => entry.id === id);
      if (failed) {
        captureMutationEcho({
          kind: failed.kind,
          ms: Date.now() - failed.at,
          ok: false,
          remote: false,
        });
        // The failure itself (#121): the op KIND and its catalogue code
        // only — never the summary or the message, both carry user text.
        captureOpFailed({ kind: failed.kind, code: code ?? null });
        // The revert is about to restore the durable state — flash the
        // entities where they reappear (#121).
        ctx.markReverted([...failed.guards, ...failed.tempIds]);
      }
      // #267 — one place per failure: a QUEUED re-send's refusal is the
      // queue panel's alone (the author may not be watching): retire
      // the op quietly — the revert still runs (dismiss releases the
      // guards and re-merges), but no toast and no tray line.
      if (retiresQuietly(spec, message)) {
        ctx.failAwaiting([...(spec.tempIds ?? [])], message, code);
        ctx.dismiss(id);
        return;
      }
      // Mark failed (guards drop) and re-merge: the durable state wins
      // again for this op's entities — that IS the revert.
      ctx.refused.add(id);
      ctx.setOps((draft) => {
        const op = draft.list.find((entry) => entry.id === id);
        if (op && op.status === 'inFlight') {
          op.status = 'failed';
          op.error = message;
          op.code = code;
        }
      });
      // A failed create takes its parked follow-ups with it — the ids
      // they wait on will never mint (#230).
      ctx.failAwaiting([...(spec.tempIds ?? [])], message, code);
      ctx.requestReplay();
    };

    const timeout = setTimeout(() => fail(new Error('Timed out')), ACK_TIMEOUT_MS);
    send(resolvedArgs(spec)).then(
      (ack) => {
        settled = true;
        clearTimeout(timeout);
        // The write landed, so the sweep may watch its echo again.
        ctx.cancelRetry(id);
        // A create's ACK often carries the minted row — resolve its
        // follow-ups now, a round-trip before the echo would (#230).
        let resolved = false;
        for (const [tempId, durableId] of Object.entries(spec.resolveAck?.(ack) ?? {})) {
          if (durableId) {
            ctx.rememberResolved(tempId, durableId);
            resolved = true;
          }
        }
        if (resolved) ctx.pump();
        // ACK: the guard holds only until the echo retires it; the sweep
        // makes sure a lost echo can't wedge the view behind a stale guard.
        setTimeout(() => ctx.sweep(), sweepDelayMs);
        // Echo safety net: if the live stream doesn't deliver the echo
        // within the grace window (realtime can die silently), fetch the
        // durable snapshot directly and feed it — a landed write retires
        // immediately instead of surfacing a false failure.
        setTimeout(() => void ctx.refreshNow(), ECHO_GRACE_MS);
      },
      (error: unknown) => fail(error),
    );
  }

  /** Retry a failed op's server call (the local change is still applied —
   *  a successful echo retires it through the normal merge path). A
   *  follow-up whose create is still pending re-parks; one whose create
   *  has since minted sends the resolved id (#230). */
  function retry(opId: string) {
    const spec = ctx.specs.get(opId);
    if (!spec) return;
    if (!spec.send) return; // provisional relay — nothing to re-send here
    // #145 — an op already waiting out a backoff is in flight with its
    // change applied; re-entering it would double-apply (a create would
    // push a second temp row). Nothing to do.
    if (ctx.retrying.has(opId)) return;
    ctx.setOps((draft) => {
      const op = draft.list.find((entry) => entry.id === opId);
      if (op) {
        op.status = 'inFlight';
        op.error = undefined;
        op.code = undefined;
        op.at = Date.now();
      }
    });
    ctx.refused.delete(opId);
    ctx.resumed.add(opId);
    // The revert undid the local change on failure — re-apply it.
    ctx.setView((draft) => {
      spec.apply(draft);
    });
    // The retried write may already be durable (a transport-level first
    // failure) — arm the LOST-ECHO check fast, not the full ACK window.
    dispatchOp(opId, spec, RETRY_SWEEP_MS);
  }

  return { dispatchOp, retry };
}
