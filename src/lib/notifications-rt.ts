// The rt v2 inbox source (card #293, ADR-0030 D2 + RT06): flag ON the
// personal topic replaces the v1 inbox channel — the transport joins
// `user:<uid>` (0134's unversioned data topic, the receive gate 0128
// built), and every id-only notice for `notification` or
// `workspace_invite` drives the ONE targeted re-read: getMyInbox, the
// joined display shape the ADR names as THE targeted read for
// notifications. `notificationsStream` is never invoked, its
// postgres_changes channels never created.
//
// What rides `user:<uid>` (0134):
//   * notification  — insert (a fresh row: bell count up, a toast),
//     update (a seen-at mark: the count drops in the other context),
//     delete (a cascade) — all one re-read.
//   * workspace_invite — create / revoke / accept-elsewhere (the #140
//     parity): the re-read re-attaches the invite's LIVE status from
//     workspace_invites, so an accept from the email link or another
//     device flips the panel's badge without this device answering.
//   * workspace_member — a member's OWN membership change. Deliberately
//     NOT an inbox re-read trigger: the v1 inbox bindings never watched
//     memberships (A7 parity — no behavior invented here).
//
// One fork, one read (A5): the bell and the feed share this module's
// fork — the same way the v1 path shares the 'inbox' liveQuery channel
// — so a notice burst is ONE re-read for every inbox surface, and two
// consumers share ONE `user:<uid>` channel (the transport ref-counts).
//
// Flag off (D8/A7): the stream is empty — no channel, no version read,
// no notice handling, no re-read. Nothing here runs.
import { liveQuery } from '@solidjs/router';

import { cancellable, type CancellableStream } from './cache';
import { getMyInbox, notificationsStream, type NotificationRow } from './notifications';
import { getFlagSnapshot, flagValue } from './flags/snapshot';
import { createRtTransport, type RtTransport } from './rt/connection';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type InboxRtOptions = {
  /** The flag gate (D8). False: the stream is empty — the v1 live
   *  channel is the only path (A7, byte-identical). */
  enabled: () => boolean;
  /** The signed-in user (the personal topic's owner, 0128's gate).
   *  Null: empty stream — signed out is the components' state, not
   *  this module's. */
  meId: () => string | null;
};

export type InboxRt = {
  /** One consumer's stream: the seed read (or the fork's rows), then
   *  one re-read landing per notice burst. Cancel releases the
   *  consumer's reference; the last release disposes the transport. */
  stream: () => CancellableStream<NotificationRow[]>;
};

// ── the fork: the shared inbox rows (the bell's and the feed's) ────────
type Fork = {
  rows: NotificationRow[] | null;
  version: number;
  waiters: Array<() => void>;
};

export function createInboxRt(options: InboxRtOptions): InboxRt {
  const fork: Fork = { rows: null, version: 0, waiters: [] };
  let refs = 0;

  const bump = (): void => {
    fork.version += 1;
    for (const wake of fork.waiters.splice(0)) wake();
  };

  // The targeted re-read, coalesced: one in-flight read, one queued
  // behind it (a burst that lands mid-read is the follow-up read —
  // never a stack). A failed read keeps the last rows standing; a
  // failed SEED ends the consumer's stream quietly (the bell's
  // saved-copy seed already painted — the #259 contract).
  let inFlight: Promise<boolean> | null = null;
  let queued = false;
  const reread = (): Promise<boolean> => {
    if (inFlight) {
      queued = true;
      return inFlight;
    }
    inFlight = (async () => {
      try {
        const rows = await getMyInbox();
        fork.rows = rows;
        bump();
        return true;
      } catch {
        return false;
      } finally {
        inFlight = null;
        if (queued) {
          queued = false;
          void reread();
        }
      }
    })();
    return inFlight;
  };

  const transport: RtTransport = createRtTransport({
    enabled: (scope) => options.enabled() && scope.kind === 'user' && scope.id === options.meId(),
    onFoldEvents: () => {}, // the inbox folds nothing — the re-read is the whole answer
    onRows: () => {}, // the notice path is onNotices (below) — no generic reads run
    // The consumer's own notice path (the transport's generic single-row
    // read would be dead weight here — the joined re-read IS the D2
    // targeted read). Membership notices are not inbox events (above).
    onNotices: (notices) => {
      if (notices.some((n) => n.entity === 'notification' || n.entity === 'workspace_invite')) {
        void reread();
      }
    },
  });

  const stream = (): CancellableStream<NotificationRow[]> => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      bump(); // settle the parked waiter so the generator can return
    };
    const generator = async function* (): AsyncGenerator<NotificationRow[]> {
      const meId = options.meId();
      if (!meId || !UUID.test(meId) || !options.enabled()) return;
      refs += 1;
      const scope = { kind: 'user' as const, id: meId };
      transport.acquire(scope);
      try {
        // The seed: the fork's rows (a second consumer joins on the
        // first's — the shared fork is the dedupe) or ONE read.
        if (fork.rows === null) await reread();
        if (cancelled || fork.rows === null) return; // seed failed (offline)
        let seen = fork.version;
        yield fork.rows;
        // Live: every re-read landing is a durable emission.
        while (!cancelled) {
          if (fork.version === seen) {
            await new Promise<void>((resolve) => fork.waiters.push(resolve));
          }
          if (cancelled) return;
          seen = fork.version;
          yield fork.rows;
        }
      } finally {
        transport.release(scope);
        refs -= 1;
        if (refs <= 0) {
          // The last consumer left (sign-out unmounts the chrome):
          // every channel down, the fork reset for the next session.
          transport.dispose();
          fork.rows = null;
          fork.version = 0;
          fork.waiters = [];
        }
      }
    };
    return cancellable(generator(), cancel);
  };

  return { stream };
}

// ── the shared instance (the bell's and the feed's ONE fork) ───────────
// The v1 path shares the 'inbox' liveQuery channel; this is the v2
// shape of the same sharing. The first consumer configures the gate —
// both components pass equivalent closures.

let shared: { rt: InboxRt; refs: number } | null = null;

export function inboxRtStream(options: InboxRtOptions): CancellableStream<NotificationRow[]> {
  if (!shared) shared = { rt: createInboxRt(options), refs: 0 };
  shared.refs += 1;
  const rt = shared.rt;
  const inner = rt.stream();
  // Wrap so THIS consumer's cancel releases its reference; the last
  // cancel tears the shared instance down with it.
  return cancellable({
    async *[Symbol.asyncIterator]() {
      try {
        for await (const rows of inner) yield rows;
      } finally {
        inner.cancel();
        if (shared && --shared.refs <= 0) shared = null;
      }
    },
  });
}

// ── the components' entry: the source chooser ──────────────────────────
// The bell and the feed live in the app SHELL, whose bundle budget has
// no room for the flags snapshot machinery — so the flag decision lives
// HERE, in the dynamically-imported module (the components import only
// this). Flag ON: the personal-topic stream. Flag OFF: the exact v1
// source the components created before this card — liveQuery over
// notificationsStream on the 'inbox' channel — byte-identical (A7), the
// same sharing the v1 channel always had.
export async function inboxSource(
  meId: () => string | null,
): Promise<AsyncIterable<NotificationRow[]>> {
  const snapshot = await getFlagSnapshot();
  if (flagValue(snapshot, 'rt_v2_workspace') === true) {
    return inboxRtStream({ enabled: () => true, meId });
  }
  return liveQuery(notificationsStream, 'inbox')();
}
