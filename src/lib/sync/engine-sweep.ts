// The engine's sweep and its provisional (relayed) op machinery (#137
// split): applyRemote/failRemote — another viewer's prediction, applied
// with the same instant apply and guards, retired by the echo or the
// TTL — the seen-relay registry that dedupes broadcasts, and the 5s
// sweep: off-stream echo retirement, stale guards, expired provisionals.
// Pure move from engine.ts; the shared engine state arrives on the
// context (engine-context.ts).

import { captureMutationEcho, captureOpFailed } from '../telemetry';
import { ACK_TIMEOUT_MS, REMOTE_TTL_MS } from './engine-timings';
import type { SyncContext } from './engine-context';
import type { OpSpec, PendingOp } from './types';

export function createEngineSweep<S extends object>(
  ctx: SyncContext<S>,
): {
  sweep: () => void;
  applyRemote: (spec: OpSpec<S>, opId: string) => string | null;
  failRemote: (opId: string) => void;
} {
  // ── provisional (relayed) ops ─────────────────────────────────────────
  /** Relay ids seen recently — a broadcast can be re-delivered. */
  const seenRemote: string[] = [];
  const seenRemoteSet = new Set<string>();
  const rememberRemote = (id: string) => {
    seenRemote.push(id);
    seenRemoteSet.add(id);
    if (seenRemote.length > 512) seenRemoteSet.delete(seenRemote.shift() as string);
  };

  function applyRemote(spec: OpSpec<S>, opId: string): string | null {
    if (seenRemoteSet.has(opId)) return null; // duplicate relay
    rememberRemote(opId);
    ctx.enter(spec, opId, true);
    // No send, no ACK, no timeout: the AUTHOR owns the write and its
    // failure handling. Retirement is the echo; the TTL sweep below is
    // the safety net for an author that vanished mid-write.
    return opId;
  }

  function failRemote(opId: string): void {
    const tempIds = [...(ctx.ops.list.find((entry) => entry.id === opId)?.tempIds ?? [])];
    ctx.setOps((draft) => {
      const index = draft.list.findIndex((entry) => entry.id === opId);
      if (index >= 0 && draft.list[index].remote && draft.list[index].status === 'inFlight') {
        draft.list.splice(index, 1);
      }
    });
    ctx.specs.delete(opId);
    // The prediction reverts on the next emission pass (guards released);
    // a follow-up parked behind it can never send — release it too (#230).
    ctx.failAwaiting(tempIds, 'Timed out');
    ctx.requestReplay();
  }

  /** Retire in-flight ops whose echo landed outside a snapshot pass, and
   *  flag guards that have been stuck far too long. Provisional (relayed)
   *  ops that never echo are dropped SILENTLY at their TTL — the author
   *  owns the failure; receivers just fall back to the durable state. */
  function sweep() {
    const current = [...ctx.ops.list];
    const retiring: string[] = [];
    const stale: string[] = [];
    const expiredRemote: string[] = [];
    for (const op of current) {
      if (op.status !== 'inFlight') continue;
      const spec = ctx.specs.get(op.id);
      if (spec?.echo(ctx.lastDurable)) {
        retiring.push(...op.guards, ...op.tempIds);
      } else if (op.remote) {
        if (Date.now() - op.at > REMOTE_TTL_MS) expiredRemote.push(op.id);
      } else if (
        !ctx.parked.has(op.id) &&
        !ctx.held.has(op.id) &&
        !ctx.retrying.has(op.id) &&
        Date.now() - op.at > ACK_TIMEOUT_MS * 4
      ) {
        // Stale = ACK'd (or wedged) but the echo never landed. A PARKED
        // follow-up is neither — it never sent, so nothing of ITS own can
        // time out; it fails with its create through failAwaiting below,
        // which also gives it the cause message this branch omits.
        stale.push(op.id);
      }
    }
    if (retiring.length > 0 || stale.length > 0 || expiredRemote.length > 0) {
      if (retiring.length > 0) {
        const retired: PendingOp[] = [];
        ctx.setOps((draft) => {
          for (const op of [...draft.list]) {
            const spec = ctx.specs.get(op.id);
            if (op.status === 'inFlight' && spec?.echo(ctx.lastDurable)) {
              const index = draft.list.indexOf(op);
              if (index >= 0) {
                retired.push(op);
                draft.list.splice(index, 1);
              }
            }
          }
        });
        for (const op of retired) {
          captureMutationEcho({
            kind: op.kind,
            ms: Date.now() - op.at,
            ok: true,
            remote: !!op.remote,
          });
          if (!op.remote) ctx.specs.get(op.id)?.telemetry?.();
          ctx.cancelRetry(op.id);
        }
        // A create that retired off-stream still minted its ids — its
        // parked follow-ups dispatch against them (#230).
        ctx.resolveRetired(retired, ctx.lastDurable);
      }
      if (stale.length > 0) {
        ctx.setOps((draft) => {
          for (const entry of draft.list) {
            if (stale.includes(entry.id) && entry.status === 'inFlight') {
              entry.status = 'failed';
            }
          }
        });
        for (const id of stale) {
          const op = current.find((entry) => entry.id === id);
          ctx.cancelRetry(id);
          if (op) {
            captureMutationEcho({
              kind: op.kind,
              ms: Date.now() - op.at,
              ok: false,
              remote: false,
            });
            captureOpFailed({ kind: op.kind, code: op.code ?? null });
            ctx.markReverted([...op.guards, ...op.tempIds]);
          }
        }
        // A create stuck this long will never mint — release its parked
        // follow-ups instead of leaving them queued behind a dead op.
        ctx.failAwaiting(
          stale.flatMap((id) => current.find((op) => op.id === id)?.tempIds ?? []),
          'Timed out',
        );
      }
      if (expiredRemote.length > 0) {
        ctx.setOps((draft) => {
          draft.list = draft.list.filter(
            (entry) =>
              !(entry.remote && expiredRemote.includes(entry.id) && entry.status === 'inFlight'),
          );
        });
        for (const id of expiredRemote) ctx.specs.delete(id);
        ctx.failAwaiting(
          expiredRemote.flatMap((id) => current.find((op) => op.id === id)?.tempIds ?? []),
          'Timed out',
        );
      }
      // The view converges on the next emission pass (guards are gone).
      ctx.requestReplay();
    }
  }

  return { sweep, applyRemote, failRemote };
}
