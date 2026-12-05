// Extracted from the team route (card #137): the roster — who's on the
// team, role promote/demote, removal, and the add-a-member form. A panel
// is its own module so the route stays a wiring file (L5 rule 6).
// Render-only: the ops go out through onAction (the route's error/notice
// wrapper); the workspace detail lives with the route.
import { For, Show } from 'solid-js';

import { Avatar } from '../Avatar';
import { addTeamMember, removeTeamMember, setTeamMemberRole } from '../../lib/teams';
import { useOffline } from '../../lib/use-offline';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import type { Member, TeamView } from '../../lib/workspaces';

export function TeamMembers(props: {
  teamId: string;
  team: TeamView | null;
  /** The workspace's members — avatars resolve, the add form offers
   *  everyone not yet on the team. */
  workspaceMembers: Member[];
  isAdmin: () => boolean;
  canManage: () => boolean;
  /** The viewer's workspace role, for the manage-everything explainer. */
  wsRole: string;
  /** Run a team op through the route's error/notice wrapper. */
  onAction: (run: () => Promise<unknown>, ok: string) => void;
}) {
  // Every team op here is a direct server call (no outbox): offline the
  // controls say why, disabled.
  const offline = useOffline();
  // L5 rule 7 (card #118): the roster sits in its own panel boundary.
  return (
    <PanelBoundary name="members" route="team">
      <section class="mt-8">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Members · {props.team?.members.length ?? 0} <OfflineNote />
        </h2>
        <Show when={props.team}>
          <p class="mb-3 mt-1 text-xs text-neutral-400">
            @mentioning the team notifies every member — each with their own notification.
          </p>
          <Show when={props.isAdmin()}>
            <p class="mb-3 -mt-2 text-xs font-medium text-violet-600 dark:text-violet-400">
              You're a workspace {props.wsRole} — you can manage every team, its people, and its
              board access.
            </p>
          </Show>
          <ul class="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            <For each={props.team?.members}>
              {(member) => {
                const person = () =>
                  props.workspaceMembers.find((m) => m.user_id === member.user_id);
                return (
                  <li class="flex items-center gap-3 px-4 py-3">
                    <Avatar
                      src={person()?.avatar_url}
                      name={person()?.display_name}
                      email={person()?.email}
                      size="sm"
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium">
                        {person()?.display_name ?? person()?.email ?? 'Former member'}
                      </span>
                      <span class="block truncate text-xs text-neutral-400">
                        {person()?.email ?? ''}
                      </span>
                    </span>
                    <Show when={person()?.role === 'owner'}>
                      <span
                        title="Workspace owner — can manage every team"
                        class="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-950 dark:text-violet-300"
                      >
                        ws owner
                      </span>
                    </Show>
                    <Show when={person()?.role === 'admin'}>
                      <span
                        title="Workspace admin — can manage every team"
                        class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                      >
                        ws admin
                      </span>
                    </Show>
                    <Show
                      when={member.role === 'admin'}
                      fallback={
                        <Show when={props.canManage()}>
                          <button
                            type="button"
                            title="Make a team admin"
                            disabled={offline()}
                            class="rounded-lg px-2 py-0.5 text-[11px] font-medium text-neutral-400 hover:bg-neutral-100 hover:text-indigo-600 disabled:opacity-50 dark:hover:bg-neutral-800 dark:hover:text-indigo-400"
                            onClick={() =>
                              void props.onAction(
                                () =>
                                  setTeamMemberRole({
                                    teamId: props.teamId,
                                    userId: member.user_id,
                                    role: 'admin',
                                  }),
                                'Promoted to team admin ✓',
                              )
                            }
                          >
                            ↑ admin
                          </button>
                        </Show>
                      }
                    >
                      <span class="flex items-center gap-1">
                        <span class="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                          team admin
                        </span>
                        {/* Workspace admins can demote team admins back to
                          member (the policy allows exactly them). */}
                        <Show when={props.isAdmin()}>
                          <button
                            type="button"
                            title="Make a normal member"
                            disabled={offline()}
                            class="rounded-lg px-2 py-0.5 text-[11px] font-medium text-neutral-400 hover:bg-neutral-100 hover:text-indigo-600 disabled:opacity-50 dark:hover:bg-neutral-800 dark:hover:text-indigo-400"
                            onClick={() =>
                              void props.onAction(
                                () =>
                                  setTeamMemberRole({
                                    teamId: props.teamId,
                                    userId: member.user_id,
                                    role: 'member',
                                  }),
                                'Demoted to member ✓',
                              )
                            }
                          >
                            ↓ member
                          </button>
                        </Show>
                      </span>
                    </Show>
                    <Show when={props.canManage()}>
                      <button
                        type="button"
                        title="Remove from team"
                        disabled={offline()}
                        class="rounded-lg px-1.5 py-0.5 text-xs text-neutral-400 hover:bg-red-50 hover:text-red-500 disabled:opacity-50 dark:hover:bg-red-950"
                        onClick={() =>
                          void props.onAction(
                            () =>
                              removeTeamMember({
                                teamId: props.teamId,
                                userId: member.user_id,
                              }),
                            'Removed from the team',
                          )
                        }
                      >
                        ×
                      </button>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>

          {/* Add a member (ws members not already on the team). */}
          <Show when={props.canManage()}>
            <form
              class="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const select = event.currentTarget.querySelector<HTMLSelectElement>('select');
                const userId = select?.value ?? '';
                if (!userId || !select) return;
                select.value = '';
                void props.onAction(
                  () => addTeamMember({ teamId: props.teamId, userId }),
                  'Added to the team ✓',
                );
              }}
            >
              <select class="flex-1 text-sm" aria-label="Add a member" disabled={offline()}>
                <option value="">Add someone to the team…</option>
                <For
                  each={props.workspaceMembers.filter(
                    (m) => !props.team?.members.some((t) => t.user_id === m.user_id),
                  )}
                >
                  {(member) => (
                    <option value={member.user_id}>{member.display_name ?? member.email}</option>
                  )}
                </For>
              </select>
              <button
                type="submit"
                disabled={offline()}
                class="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Add
              </button>
            </form>
          </Show>
        </Show>
      </section>
    </PanelBoundary>
  );
}
