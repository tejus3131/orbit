// A user's public profile — the people counterpart of the team page:
// identity, live status, the teams you share, and the agent/docs links.
// Offline (#261): the read serves what is saved on this device through
// the offline wrapper (profile-view.ts); when nothing was saved it says
// it needs a connection — never "you don't share a workspace", which
// is only ever the SERVER's answer. Back online, the load re-runs on
// its own.
import { Title } from '@solidjs/meta';
import { useNavigate, type RouteProps } from '@solidjs/router';
import { For, Show, Switch, Match, createEffect, createSignal } from 'solid-js';

import { Avatar } from '../../components/Avatar';
import { MembershipWatch } from '../../components/MembershipWatch';
import { userProfile, type PublicProfile } from '../../lib/profile-view';
import { isNetworkFailure } from '../../lib/errors/network';
import { useOffline } from '../../lib/use-offline';
import { brand } from '../../lib/brand';

const TEAM_ROLE_STYLE: Record<string, string> = {
  admin: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  member: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
};

/** What the read left the page with: the server's answer (a profile, or
 *  its honest "not visible" null), or a failure the network owns. */
type Load =
  | { kind: 'loading' }
  | { kind: 'loaded'; profile: PublicProfile | null }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

export default function UserProfilePage(props: RouteProps<'/u/:userId'>) {
  const navigate = useNavigate();
  const offline = useOffline();
  const [load, setLoad] = createSignal<Load>({ kind: 'loading' });

  // The offline verdict rides the compute: the load re-runs by itself
  // the moment the connection returns (the connection page's pattern).
  createEffect(
    () => [props.params.userId, offline()] as const,
    ([userId]) => {
      setLoad({ kind: 'loading' });
      void userProfile(userId)
        .then((profile) => setLoad({ kind: 'loaded', profile }))
        .catch((error: unknown) => {
          // A transport failure is the network's word — saved data or
          // "needs a connection", never a claim about sharing. Any other
          // failure is a read that didn't answer, which the retry owns.
          setLoad(isNetworkFailure(error) ? { kind: 'unreachable' } : { kind: 'failed' });
        });
    },
  );

  const retry = () => {
    // The effect's own re-run (a param or connectivity flip) is the
    // normal path; Retry is the manual arm for a read that failed while
    // online.
    void userProfile(props.params.userId)
      .then((profile) => setLoad({ kind: 'loaded', profile }))
      .catch(() => setLoad({ kind: 'failed' }));
  };

  /** The profile once the read answered — null is the server's honest
   *  "not visible"; undefined means it hasn't answered yet. */
  const answered = (): PublicProfile | null | undefined => {
    const state = load();
    return state.kind === 'loaded' ? state.profile : undefined;
  };

  return (
    <main class="mx-auto max-w-2xl px-4 py-10">
      <MembershipWatch />
      <Title>Profile — {brand.name}</Title>
      <Switch>
        <Match when={load().kind === 'loading'}>
          <p class="animate-pulse text-sm text-neutral-400">Loading profile…</p>
        </Match>
        <Match when={load().kind === 'unreachable'}>
          <div class="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
            Offline — this profile needs a connection to open.
          </div>
        </Match>
        <Match when={load().kind === 'failed'}>
          <div class="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
            Couldn't load this profile — the read didn't answer.
            <button
              type="button"
              class="mt-2 block w-full text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              onClick={retry}
            >
              Try again
            </button>
          </div>
        </Match>
        <Match when={answered() === null}>
          <div class="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
            No visible profile for that person — you don't share a workspace with them.
          </div>
        </Match>
        <Match when={answered()}>
          {(person) => (
            <>
              <div class="flex items-center gap-4">
                <Avatar
                  src={person().avatar_url}
                  name={person().display_name}
                  email={person().email}
                  size="lg"
                />
                <div class="min-w-0">
                  <h1 class="truncate text-xl font-bold tracking-tight">
                    {person().display_name ?? person().email ?? 'Someone'}
                  </h1>
                  <Show when={person().email}>
                    <p class="truncate text-sm text-neutral-400">{person().email}</p>
                  </Show>
                  <Show when={person().status}>
                    {(status) => (
                      <p class="mt-1 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        <span>{status().emoji ?? '💬'}</span>
                        <span>{status().label ?? 'Set a status'}</span>
                        <Show when={status().dnd}>
                          <span title="Do not disturb — notifications silenced">· 🔕 DND</span>
                        </Show>
                      </p>
                    )}
                  </Show>
                </div>
              </div>

              <section class="mt-8">
                <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
                  Teams you share
                </h2>
                <Show
                  when={person().teams.length > 0}
                  fallback={
                    <p class="mt-2 text-sm text-neutral-400">No shared teams in your workspaces.</p>
                  }
                >
                  <ul class="mt-3 divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
                    <For each={person().teams}>
                      {(team) => (
                        <li class="flex items-center gap-3 px-4 py-3">
                          <span class="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-100 text-sm dark:bg-emerald-500/15">
                            👥
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm font-medium">{team.teamName}</span>
                            <span class="block truncate text-xs text-neutral-400">
                              {team.workspaceName}
                            </span>
                          </span>
                          <span
                            class={`rounded-full px-2 py-0.5 text-[11px] font-medium ${TEAM_ROLE_STYLE[team.role] ?? TEAM_ROLE_STYLE.member}`}
                          >
                            {team.role === 'admin' ? 'team admin' : 'member'}
                          </span>
                          <a
                            href={`/w/${team.workspaceId}/t/${team.teamId}`}
                            class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            Open →
                          </a>
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </section>
            </>
          )}
        </Match>
      </Switch>

      <section class="mt-10 rounded-2xl border border-dashed border-neutral-300 p-5 dark:border-neutral-700">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Work with agents
        </h2>
        <p class="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
          Connect Claude, Cursor, or your own AI agents to this workspace — they act with your
          permissions, nothing more.
        </p>
        <div class="mt-3 flex flex-wrap gap-2">
          <a
            href="/docs/mcp"
            class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            MCP connection docs
          </a>
          <button
            type="button"
            class="text-xs font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
            onClick={() => navigate(-1)}
          >
            ← Back
          </button>
        </div>
      </section>
    </main>
  );
}
