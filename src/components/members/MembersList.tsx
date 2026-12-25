// The member roster: who is here, their role and teams. Removal sits behind
// the row's menu and a dialog that says what stays (journeys: Leaving X2).
//
// The roster reads the ENTITY STORE by workspace (#134 slice 3): a role
// change is one store write and every surface reading the roster moves in
// that frame. The snapshot slice is only the cold-paint fallback.
import { For, Show, createSignal } from 'solid-js';

import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { EntityChip } from '../ui/EntityChip';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { Select } from '../ui/Select';
import { Surface } from '../ui/Surface';
import { FOCUS } from '../ui/styles';
import {
  removeMember,
  updateMemberRole,
  type Member,
  type WorkspaceRole,
} from '../../lib/workspaces';
import { useEntities } from '../../lib/entity-store';
import { useOffline } from '../../lib/use-offline';
import { personPath, teamPath } from '../../lib/nav/addresses';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

const ROLE_LABEL: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
};
const ROLE_AS: Record<WorkspaceRole, string> = {
  owner: 'an owner',
  admin: 'an admin',
  member: 'a member',
};
const ROLES: WorkspaceRole[] = ['owner', 'admin', 'member'];
const TEAMS_SHOWN = 3;

export function MembersList(props: {
  workspaceId: string;
  workspaceName?: string;
  members: Member[];
  meId: string | null;
  isAdmin: () => boolean;
  isOwner: () => boolean;
  /** A change someone prepared elsewhere, by a link: asked about, never done
   *  without their click here. */
  asked?: { personId: string; change: WorkspaceRole | 'remove' } | null;
  onAsked?: () => void;
  onError: (message: string | null) => void;
  /** Enqueue a member op through the page's engine + relay. */
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
}) {
  const [removing, setRemoving] = createSignal<Member | null>(null);
  // Role changes and removals are relayed ops — offline there is no echo to
  // retire them, so the controls are disabled (the header says why).
  const offline = useOffline();
  const entities = useEntities();
  const members = () => {
    const stored = entities.membersOfWorkspace(props.workspaceId);
    return stored.length > 0 ? stored : props.members;
  };
  const teamsOf = (userId: string) =>
    entities
      .teamsOfWorkspace(props.workspaceId)
      .filter((team) => entities.teamMembersOf(team.id).some((m) => m.user_id === userId));

  /** Admins manage members; owners also manage other owners (that is how
   *  ownership is handed on). Your own role is never changed from here. */
  const canChangeRole = (member: Member) =>
    member.user_id !== props.meId &&
    (props.isAdmin() || props.isOwner()) &&
    (member.role !== 'owner' || props.isOwner());

  const nameOf = (member: Member) => member.display_name || member.email || 'Someone';

  const changeRole = (userId: string, role: WorkspaceRole) => {
    props.onError(null);
    props.onRunOp({ kind: 'member-role', userId, role }, () =>
      updateMemberRole({ workspaceId: props.workspaceId, userId, role }),
    );
  };

  const asked = () => {
    const member = members().find((one) => one.person_id === props.asked?.personId);
    return member && props.asked ? { member, change: props.asked.change } : null;
  };
  const leaving = () => {
    const wanted = asked();
    return (
      removing() ?? (wanted?.change === 'remove' && mayRemove(wanted.member) ? wanted.member : null)
    );
  };
  const mayRemove = (member: Member) => props.isAdmin() && member.user_id !== props.meId;
  /** The role asked for, or why it can't be given. */
  const newRole = () => {
    const wanted = asked();
    if (!wanted || leaving()) return null;
    const { member, change } = wanted;
    if (change !== 'remove' && member.role === change) {
      return { member, change, refused: `Their role is already ${ROLE_LABEL[change]}.` };
    }
    const allowed =
      change !== 'remove' && canChangeRole(member) && (change !== 'owner' || props.isOwner());
    return { member, change, refused: allowed ? null : 'Your own role here does not allow it.' };
  };
  const close = () => {
    setRemoving(null);
    props.onAsked?.();
  };

  const remove = (userId: string) => {
    props.onError(null);
    close();
    props.onRunOp({ kind: 'member-removed', userId }, () =>
      removeMember({ workspaceId: props.workspaceId, userId }),
    );
  };

  return (
    <>
      <Surface>
        <ul class="divide-y divide-orb-line">
          <For each={members()}>
            {(member) => {
              const teams = () => teamsOf(member.user_id);
              return (
                <li class="flex flex-wrap items-center gap-x-orb-3 gap-y-orb-2 px-orb-4 py-orb-3">
                  <Avatar src={member.avatar_url ?? undefined} name={nameOf(member)} size={32} />
                  <div class="min-w-0 flex-1">
                    <p class="flex items-center gap-orb-2">
                      <a
                        href={
                          member.person_id
                            ? personPath(member.person_id, props.workspaceId)
                            : `/u/${member.user_id}`
                        }
                        class={['truncate text-orb-md font-medium hover:underline', FOCUS]}
                      >
                        {nameOf(member)}
                      </a>
                      <Show when={member.user_id === props.meId}>
                        <span class="text-orb-xs text-orb-text-3">You</span>
                      </Show>
                    </p>
                    <p class="truncate text-orb-sm text-orb-text-2">{member.email}</p>
                  </div>
                  {/* A second line under the name on a phone; columns from `sm` up. */}
                  <div class="order-1 flex w-full flex-wrap items-center gap-orb-2 pl-11 sm:order-none sm:w-auto sm:pl-0">
                    <Show when={teams().length > 0}>
                      <div class="flex flex-wrap gap-orb-1">
                        <For each={teams().slice(0, TEAMS_SHOWN)}>
                          {(team) => (
                            <EntityChip
                              entity={{ kind: 'team', label: team.name }}
                              href={teamPath(team.id, props.workspaceId)}
                            />
                          )}
                        </For>
                        <Show when={teams().length > TEAMS_SHOWN}>
                          <span class="text-orb-xs text-orb-text-3">
                            +{teams().length - TEAMS_SHOWN}
                          </span>
                        </Show>
                      </div>
                    </Show>
                    <div class="order-first flex sm:order-none sm:w-28 sm:justify-end">
                      <Show
                        when={canChangeRole(member)}
                        fallback={
                          <span class="text-orb-sm text-orb-text-2 sm:px-orb-3">
                            {ROLE_LABEL[member.role]}
                          </span>
                        }
                      >
                        <Select
                          value={member.role}
                          disabled={offline()}
                          aria-label={`Role for ${nameOf(member)}`}
                          options={ROLES.filter((r) => props.isOwner() || r !== 'owner').map(
                            (value) => ({ value, label: ROLE_LABEL[value] }),
                          )}
                          onChange={(role) => changeRole(member.user_id, role as WorkspaceRole)}
                        />
                      </Show>
                    </div>
                  </div>
                  <div class="flex w-8 justify-end pointer-coarse:w-11">
                    <Show when={props.isAdmin() && member.user_id !== props.meId}>
                      <Menu
                        variant="ghost"
                        label={`Actions for ${nameOf(member)}`}
                        button={<Icon name="dots-three" />}
                        items={[
                          {
                            label: 'Remove from workspace',
                            icon: 'sign-out',
                            danger: true,
                            disabled: offline(),
                            onSelect: () => setRemoving(member),
                          },
                        ]}
                      />
                    </Show>
                  </div>
                </li>
              );
            }}
          </For>
        </ul>
      </Surface>

      <Dialog
        open={leaving() !== null}
        title={
          leaving()?.role === 'owner'
            ? "You can't remove an owner"
            : `Remove ${leaving() ? nameOf(leaving()!) : ''}?`
        }
        onClose={() => close()}
        actions={
          <Show
            when={leaving()?.role !== 'owner'}
            fallback={<Button onClick={() => close()}>Got it</Button>}
          >
            <Button variant="ghost" onClick={() => close()}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={offline()}
              onClick={() => leaving() && remove(leaving()!.user_id)}
            >
              Remove
            </Button>
          </Show>
        }
      >
        <Show
          when={leaving()?.role !== 'owner'}
          fallback={<p>Make them an admin or a member first, then remove them.</p>}
        >
          <p>
            They lose access to {props.workspaceName ?? 'this workspace'}: boards, teams and open
            assignments.
          </p>
          <p class="mt-orb-2 text-orb-text-2">
            Their cards, comments and messages stay, under their name.
          </p>
        </Show>
      </Dialog>

      <Show when={newRole()}>
        {(wanted) => (
          <Dialog
            open
            title={
              wanted().refused
                ? `You can't change ${nameOf(wanted().member)}`
                : `Make ${nameOf(wanted().member)} ${ROLE_AS[wanted().change as WorkspaceRole]}?`
            }
            onClose={close}
            actions={
              <Show when={!wanted().refused} fallback={<Button onClick={close}>Got it</Button>}>
                <Button variant="ghost" onClick={close}>
                  Cancel
                </Button>
                <Button
                  disabled={offline()}
                  onClick={() => {
                    const { member, change } = wanted();
                    close();
                    changeRole(member.user_id, change as WorkspaceRole);
                  }}
                >
                  Change role
                </Button>
              </Show>
            }
          >
            <p>
              {wanted().refused ??
                `Their role changes from ${ROLE_LABEL[wanted().member.role]} to ${ROLE_LABEL[wanted().change as WorkspaceRole]}.`}
            </p>
          </Dialog>
        )}
      </Show>
    </>
  );
}
