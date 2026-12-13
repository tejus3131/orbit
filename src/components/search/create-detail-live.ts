// Extracted from the search route (card #137 owns the page, card #291 the
// v2 half): the LIVE workspace-detail subscription that feeds the filter
// bar's members/tags/boards — one subscription at a time, the rt v2
// workspace topic (the only path since card #296). The route stays a
// wiring file (L5 rule 6).
import { createEffect, createMemo, onCleanup, type Accessor } from 'solid-js';

import type { CancellableStream } from '../../lib/cache';
import { getMe } from '../../lib/auth';
import { createWorkspaceRt } from '../../lib/workspaces/rt-detail';
import type { WorkspaceDetail } from '../../lib/workspaces';

export function createDetailLive(options: {
  workspaceId: Accessor<string>;
  setDetail: (detail: WorkspaceDetail | null) => void;
  /** Flag the filter-derived search as stale (a workspace switch or a
   *  stream re-yield both reshape the option lists). */
  setDirty: () => void;
  /** The workspace never arrived: nothing saved, and the read failed. */
  onFail: () => void;
  /** Changes to ask for the subscription again. */
  attempt: Accessor<number>;
}) {
  const me = createMemo(() => getMe());
  // The rt v2 workspace source (card #291): the topic folds into the
  // detail the filters read.
  const rt = createWorkspaceRt({
    workspaceId: options.workspaceId,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  // #241 — this page owns one live roster subscription at a time: the
  // effect run a workspace switch displaces, and the unmount itself, both
  // cancel the stream they replace (a raw for-await parks on a quiet
  // channel forever — the channel's wire would otherwise outlive the
  // route that opened it).
  let owned: CancellableStream<WorkspaceDetail> | null = null;
  onCleanup(() => {
    owned?.cancel();
  });
  createEffect(
    () => ({ id: options.workspaceId(), attempt: options.attempt() }),
    ({ id }, prev) => {
      if (!id) return;
      if (id !== prev?.id) {
        options.setDetail(null);
        options.setDirty();
      }
      void (async () => {
        owned?.cancel(); // the displaced run's subscription releases now
        // The source itself cache-seeds, fetches the snapshot and folds
        // the topic.
        const stream = rt.streamSource(id);
        owned = stream;
        let arrived = false;
        try {
          for await (const next of stream) {
            arrived = true;
            options.setDetail(next);
            options.setDirty();
          }
        } catch {
          // the live feed is a nice-to-have; the snapshot stands alone
        }
        // A failed read ends the stream without a word; a replaced one is
        // not a failure.
        if (!arrived && owned === stream) options.onFail();
      })();
    },
  );
}
