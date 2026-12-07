// One place per failure (#267): a server refusal used to surface twice —
// the engine's toast AND a failed record in the durable queue (the red
// chip, the panel). The rule, confirmed by the maintainer, is one
// surface per failure, picked by where the user was when it happened:
//
//   1. Refused while the author is watching (online, the action's
//      first send): the screen owns it — the engine reverts the change
//      and shows ONE toast; the record is DELETED, so nothing enters
//      the queue.
//   2. Waiting to be sent: the queue owns it alone — the op parks
//      pending, no toast (the engine already guarantees this).
//   3. A queued change refused later (a re-send after a park, or a
//      replayed record — the author may not be watching): the queue
//      panel owns it alone — the record keeps the refusal's plain
//      reason, and the engine retires the op quietly (no toast, no
//      tray line; the revert still runs).
//   4. Where the app already knows a refusal is certain (a list with
//      open cards), the control is disabled with the reason instead.
//
// A session refusal (#251) never reaches this decision: the callers
// keep its record waiting for the sign-in round trip. A RETRYABLE
// refusal (the rate limit — the engine backs off and re-sends) keeps
// its existing record handling on purpose: this card does not touch
// rate limits.
import { classifyFailure } from './retry-policy';

/** Answers "has this change already waited in the queue?" at failure
 *  time — true for a re-send after a park and for every replayed
 *  record, false for the first send of a freshly authored op. */
export type RequeuedSend = () => boolean;

/** Does the QUEUE keep this refusal (true: the record is marked
 *  failed/conflict with the plain reason, and the engine retires the
 *  op quietly — rule 3), or does the author's screen own it alone
 *  (false: the record is deleted, nothing enters the queue, and the
 *  engine fails the op exactly as it always did — rule 1)? */
export function refusalKeptByQueue(error: unknown, requeued: boolean): boolean {
  // A retryable refusal (the rate limit) keeps its existing record
  // handling: the engine backs off and re-sends, and this card does
  // not touch rate limits.
  if (classifyFailure(error).retryable) return true;
  return requeued;
}

/** #267 — does a failed send retire its op QUIETLY (the queue panel
 *  owns the refusal — rule 3), or does the author's screen own it
 *  (the toast — rule 1)? Quiet only for a QUEUED re-send's refusal:
 *  the first send of a fresh action is always the screen's, and the
 *  engine's ACK timeout is NEVER quiet (an ambiguous loss is not a
 *  refusal — the tray may offer its retry). */
export function retiresQuietly(spec: { requeuedSend?: () => boolean }, message: string): boolean {
  return spec.requeuedSend?.() === true && message !== 'Timed out';
}
