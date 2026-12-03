// The "my workspace disappeared" guard — mounted on pages that lack
// their own workspace-scoped stream (dashboard, search, profile, user
// profile, docs). When one of my memberships vanishes (removed, left,
// or the workspace was deleted underneath me), the workspace + board
// queries revalidate everywhere; if the CURRENT workspace is gone, the
// page falls back to the workspace picker. Board/members/team pages
// feel membership loss through their own streams ending instead.
import { onCleanup, onSettled } from 'solid-js';
import { createMemo } from 'solid-js';
import { liveQuery, revalidate, useNavigate } from '@solidjs/router';

import { cancellable, type CancellableStream } from '../lib/cache';
import { getMe } from '../lib/auth';
import { getMyWorkspaces, myMembershipWatch } from '../lib/workspaces';

export function MembershipWatch() {
  const navigate = useNavigate();
  const watch = liveQuery(myMembershipWatch, 'my-ws');
  const me = createMemo(() => getMe());
  // #241 — the page that mounts this watcher owns its subscription: a
  // raw for-await parks on the quiet my-ws channel forever (a generator
  // suspended at that park can never run its finally), so the unmount
  // cancels explicitly — the channel's wire releases with the route.
  let owned: CancellableStream<'removed' | 'changed'> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    owned?.cancel();
  });
  onSettled(() => {
    if (!me()?.id) return;
    void (async () => {
      try {
        // The adopt point mirrors the engine's (#241): the page may
        // leave while the query resolves — nothing will ever pull that
        // iterable, so close it here instead.
        const stream = cancellable(await watch());
        if (disposed) {
          stream.cancel();
          return;
        }
        owned = stream;
        for await (const _event of stream) {
          revalidate('workspaces');
          revalidate('boards');
          // The MCP permission caps (role + board-creation policy) re-read
          // too: the consent and connection pages must not serve stale
          // offerings after a role change or a policy change.
          revalidate('my-ws-choices');
          // Only bounce to the picker when there is no current workspace
          // left — people on OTHER workspaces stay exactly where they are.
          const list = await getMyWorkspaces();
          if (!list.some((ws) => ws.current)) navigate('/');
        }
      } catch {
        // best effort — the next navigation revalidates anyway
      }
    })();
  });
  return null;
}
