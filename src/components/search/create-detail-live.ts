// Extracted from the search route (card #137 owns the page, card #291 the
// v2 half): the LIVE workspace-detail subscription that feeds the filter
// bar's members/tags/boards — one subscription at a time, the rt v2
// workspace topic when the flag is on, the v1 workspaceStream when not.
// The route stays a wiring file (L5 rule 6).
import { liveQuery } from '@solidjs/router';
import { createEffect, createMemo, onCleanup, type Accessor } from 'solid-js';

import { cacheGet, cachePut, cachedStream, type CancellableStream } from '../../lib/cache';
import { getMe } from '../../lib/auth';
import { flagValue, getFlagSnapshot, useFlags } from '../../lib/flags/snapshot';
import { createWorkspaceRt } from '../../lib/workspaces/rt-detail';
import { getWorkspaceSnapshot, workspaceStream, type WorkspaceDetail } from '../../lib/workspaces';

export function createDetailLive(options: {
  workspaceId: Accessor<string>;
  setDetail: (detail: WorkspaceDetail | null) => void;
  /** Flag the filter-derived search as stale (a workspace switch or a
   *  stream re-yield both reshape the option lists). */
  setDirty: () => void;
}) {
  const me = createMemo(() => getMe());
  // The rt v2 workspace source (card #291): flag ON the topic folds into
  // the detail the filters read and workspaceStream is never invoked;
  // flag OFF the v1 stream below runs untouched (A7).
  const flags = useFlags();
  const rtV2 = () => flagValue(flags(), 'rt_v2_workspace');
  const rt = createWorkspaceRt({
    workspaceId: options.workspaceId,
    enabled: rtV2,
    meId: () => me()?.id ?? null,
  });
  onCleanup(() => rt.dispose());
  const workspaceLive = liveQuery(workspaceStream, 'ws-search');
  // #241 — this page owns one live roster subscription at a time: the
  // effect run a workspace switch displaces, and the unmount itself, both
  // cancel the stream they replace (a raw for-await parks on a quiet
  // channel forever — the channel's wire would otherwise outlive the
  // route that opened it).
  // The roster loads before it subscribes, so each run also checks it is
  // still the newest: a run overtaken by a switch or an unmount while it
  // awaited must not subscribe at all.
  let owned: CancellableStream<WorkspaceDetail> | null = null;
  let latestRun = 0;
  onCleanup(() => {
    latestRun += 1;
    owned?.cancel();
  });
  createEffect(
    () => options.workspaceId(),
    (id, prev) => {
      if (!id) return;
      if (id !== prev) {
        options.setDetail(null);
        options.setDirty();
      }
      const run = ++latestRun;
      void (async () => {
        owned?.cancel(); // the displaced run's subscription releases now
        // The arm decision follows create-board-sync's proven offline
        // shape: the query is AWAITED in this non-reactive continuation —
        // never read bare inside the reactive effect, where a pending
        // offline read would suspend the subscription and leave the
        // filter bar's roster empty (the #291 CI search leg). A failed
        // read answers the declared fallback (the v1 stream).
        const flagSnapshot = await Promise.resolve(getFlagSnapshot()).catch(() => undefined);
        if (run !== latestRun) return;
        if (flagValue(flagSnapshot, 'rt_v2_workspace')) {
          // v2: the source itself cache-seeds, fetches the snapshot and
          // folds the topic — the prelude below is the v1 path's.
          const stream = rt.streamSource(id);
          owned = stream;
          try {
            for await (const next of stream) {
              options.setDetail(next);
              options.setDirty();
            }
          } catch {
            // the live feed is a nice-to-have; the snapshot stands alone
          }
          return;
        }
        // Roster cache first (any board/members/team/search visit warms
        // the same key): the filter bar paints its people instantly, the
        // fetches behind revalidate and write back.
        const cached = await cacheGet<WorkspaceDetail>(`ws-detail:${id}`);
        if (run !== latestRun) return;
        if (cached) options.setDetail(cached);
        const first = await getWorkspaceSnapshot(id).catch(() => null);
        if (run !== latestRun) return;
        if (first) {
          options.setDetail(first);
          cachePut(`ws-detail:${id}`, first);
        }
        const stream = cachedStream(`ws-detail:${id}`, () => workspaceLive(id));
        owned = stream;
        try {
          for await (const next of stream) {
            options.setDetail(next);
            options.setDirty();
          }
        } catch {
          // the live feed is a nice-to-have; the snapshot stands alone
        }
      })();
    },
  );
}
