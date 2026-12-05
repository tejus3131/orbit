// The engine's clocks (#137 split): every timer the outbox machinery
// arms, each with the reason its interval is what it is. One module so
// a changed cadence is reviewable in one place — engine.ts (the poll and
// the sweep interval), engine-dispatch.ts (the ACK window, the retry
// sweep and the echo grace) and engine-sweep.ts (the provisional TTL)
// all read these.

export const ACK_TIMEOUT_MS = 10_000;
/** After a RETRY's send resolves, check for a lost echo this fast: the
 *  first attempt's failure was likely transport-level (the write may
 *  already be durable, the response lost), so the echo is expected
 *  imminently — don't hold the guard for a full ACK window (#230's
 *  dispatchOp refactor had silently widened this to ACK_TIMEOUT_MS). */
export const RETRY_SWEEP_MS = 200;

/** How long after an ACK to wait for the live echo before refreshing. */
export const ECHO_GRACE_MS = 2_500;
/** Client-side durable poll interval — realtime's silent-death fallback. */
export const POLL_MS = 20_000;
/** Sweep cadence — retire missed echoes, expire provisional TTLs. */
export const SWEEP_MS = 5_000;
/**
 * A provisional (relayed) op whose echo never lands — the author's write
 * failed silently or their client vanished. The prediction reverts to the
 * durable state after this long; the author's own outbox surfaces the
 * failure to THEM immediately.
 */
export const REMOTE_TTL_MS = 15_000;
