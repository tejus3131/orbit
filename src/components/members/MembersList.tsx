// Extracted from the members route (card #137): the member roster — role
// management (owners manage the owner tier), removal with its confirm
// step, and the owner-removal explainer. A panel is its own module so
// the route stays a wiring file (L5 rule 6).
//
// The roster reads the ENTITY STORE by workspace (#134 slice 3): a role
// change is one store write and every surface reading the roster moves
// in the frame it lands. The snapshot slice threaded as a prop is only
// the fallback for the moment the store cannot have the rows yet — a
// cold paint before the workspace detail has merged. Store first,
// snapshot fallback — never the reverse.
import { For, Show, createSignal } from 'solid-js';

import { Avatar } from '../Avatar';
import {
  removeMember,
  updateMemberRole,
  type Member,
  type WorkspaceRole,
} from '../../lib/workspaces';
import { useEntities } from '../../lib/entity-store';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

const ROLE_STYLE: Record<WorkspaceRole, string> = {
  owner: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  admin: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  member: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
};

const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member'];

export function MembersList(props: {
  workspaceId: string;
  members: Member[];
  meId: string | null;
  isAdmin: () => boolean;
  isOwner: () => boolean;
  onError: (message: string | null) => void;
  /** Enqueue a member op through the page's engine + relay. */
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
}) {
  const [confirming, setConfirming] = createSignal<string | null>(null);
  // The owner-removal explainer modal ("demote first").
  const [ownerModal, setOwnerModal] = createSignal<string | null>(null);
  // Role changes and removals are relayed ops — offline there is no
  // echo to retire them, so the controls say why, disabled.
  const offline = useOffline();
  const entities = useEntities();
  // The store's roster (joined-at ascending, the merge's own order);
  // the prop slice only when the store has no rows yet.
  const members = () => {
    const stored = entities.membersOfWorkspace(props.workspaceId);
    return stored.length > 0 ? stored : props.members;
  };

  /** Can this viewer change that member's role?
   * Admins manage members; OWNERS also manage other owners — transferring
   * ownership is exactly that (the server keeps ≥1 owner and hands over
   * workspaces.owner_id). Your own role is never changed from here. */
  const canChangeRole = (member: { user_id: string; role: WorkspaceRole }) =>
    member.user_id !== props.meId &&
    (props.isAdmin() || props.isOwner()) &&
    (member.role !== 'owner' || props.isOwner());

  const changeRole = (userId: string, role: WorkspaceRole) => {
    props.onError(null);
    props.onRunOp({ kind: 'member-role', userId, role }, () =>
      updateMemberRole({ workspaceId: props.workspaceId, userId, role }),
    );
  };

  const remove = (userId: string) => {
    props.onError(null);
    props.onRunOp({ kind: 'member-removed', userId }, async () => {
      await removeMember({ workspaceId: props.workspaceId, userId });
      setConfirming(null);
    });
  };

  return (
    <>
      {/* ── members ────────────────────────────────────────────── */}
      <section class="mt-6">
        <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Members <OfflineNote />
        </h2>
        <p class="mb-3 text-xs text-neutral-400">
          Roles live here. What each person can do on a specific board is granted in that board's
          settings (⚙) — new members start with access to no boards.
        </p>
        <ul class="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
          <For each={members()}>
            {(member) => (
              <li class="px-4 py-3">
                <div class="flex flex-wrap items-center gap-3">
                  <Avatar
                    src={member.avatar_url}
                    name={member.display_name}
                    email={member.email}
                    size="sm"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm font-medium">
                      {member.display_name || member.email}
                      {member.user_id === props.meId ? (
                        <span class="ml-1 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                          You
                        </span>
                      ) : null}
                    </span>
                    <span class="block truncate text-xs text-neutral-400">{member.email}</span>
                  </span>

                  <Show
                    when={canChangeRole(member)}
                    fallback={
                      <span
                        class={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${ROLE_STYLE[member.role]}`}
                      >
                        {member.role}
                      </span>
                    }
                  >
                    <select
                      value={member.role}
                      disabled={offline()}
                      aria-label={`Role for ${member.display_name ?? member.email}`}
                      class="w-28 text-xs"
                      onChange={(e) =>
                        void changeRole(member.user_id, e.currentTarget.value as WorkspaceRole)
                      }
                    >
                      <For each={props.isOwner() ? ROLES : ROLES.filter((r) => r !== 'owner')}>
                        {(role) => <option value={role}>{role}</option>}
                      </For>
                    </select>
                  </Show>

                  <Show
                    when={confirming() === member.user_id}
                    fallback={
                      <Show when={props.isAdmin() && member.user_id !== props.meId}>
                        <button
                          type="button"
                          title="Remove member"
                          disabled={offline()}
                          class="rounded-lg px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950"
                          onClick={() => {
                            if (member.role === 'owner') {
                              setOwnerModal(member.display_name || member.email);
                              return;
                            }
                            setConfirming(member.user_id);
                          }}
                        >
                          Remove
                        </button>
                      </Show>
                    }
                  >
                    <button
                      type="button"
                      disabled={offline()}
                      class="rounded-lg bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-600 disabled:opacity-50 dark:bg-red-950 dark:text-red-400"
                      onClick={() => void remove(member.user_id)}
                    >
                      Really remove?
                    </button>
                  </Show>
                </div>
              </li>
            )}
          </For>
        </ul>
      </section>

      {/* The owner-removal explainer: an owner is demoted first. */}
      <Show when={ownerModal()}>
        {(name) => (
          <div
            class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/40 p-4"
            onClick={() => setOwnerModal(null)}
          >
            <div
              class="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-5 text-center shadow-2xl dark:border-neutral-800 dark:bg-neutral-900"
              onClick={(event) => event.stopPropagation()}
            >
              <p class="text-2xl">🛡️</p>
              <h3 class="mt-2 text-sm font-semibold">You can't remove an owner</h3>
              <p class="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                {name()} is an owner of this workspace. Make them an admin or a member first (their
                role dropdown above), then remove them.
              </p>
              <button
                type="button"
                class="mt-4 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                onClick={() => setOwnerModal(null)}
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </Show>
    </>
  );
}
