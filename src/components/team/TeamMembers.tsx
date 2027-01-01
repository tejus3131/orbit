// Who is on the team, their team role, and adding people. Role changes and
// removal sit in each row's menu.
import { For, Show } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { ROWS } from '../members/EntityPage';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { SectionTitle } from '../ui/SectionTitle';
import { FOCUS } from '../ui/styles';
import { askFirst } from '../../lib/confirm';
import { addTeamMember, removeTeamMember, setTeamMemberRole } from '../../lib/teams';
import { useOffline } from '../../lib/use-offline';
import { personPath } from '../../lib/nav/addresses';
import type { Member, TeamView } from '../../lib/workspaces';
import { AddTeamMember } from './AddTeamMember';

export function TeamMembers(props: {
  workspaceId: string;
  teamId: string;
  team: TeamView | null;
  /** The workspace's members: faces resolve, and the add list offers the rest. */
  workspaceMembers: Member[];
  /** Workspace owner or admin: may also demote a team admin. */
  isAdmin: () => boolean;
  canManage: () => boolean;
  /** Run a team op through the route's feedback wrapper. */
  onAction: (run: () => Promise<unknown>, ok: string) => void;
}) {
  const offline = useOffline();
  const others = () =>
    props.workspaceMembers.filter((m) => !props.team?.members.some((t) => t.user_id === m.user_id));
  const nameOf = (member: Member | undefined) =>
    member?.display_name || member?.email || 'Former member';

  return (
    <PanelBoundary name="members" route="team">
      <section>
        <SectionTitle
          actions={
            <Show when={props.canManage()}>
              <AddTeamMember
                people={others()}
                disabled={offline()}
                onAdd={(userId) =>
                  props.onAction(
                    () => addTeamMember({ teamId: props.teamId, userId }),
                    'Added to the team',
                  )
                }
              />
            </Show>
          }
        >
          Members
        </SectionTitle>
        <Show
          when={(props.team?.members.length ?? 0) > 0}
          fallback={<p class="text-orb-md text-orb-text-2">Nobody is on this team yet.</p>}
        >
          <ul class={ROWS}>
            <For each={props.team?.members}>
              {(member) => {
                const person = () =>
                  props.workspaceMembers.find((m) => m.user_id === member.user_id);
                const role = (next: 'admin' | 'member', ok: string) => () =>
                  props.onAction(
                    () =>
                      setTeamMemberRole({
                        teamId: props.teamId,
                        userId: member.user_id,
                        role: next,
                      }),
                    ok,
                  );
                return (
                  <li class="group flex items-center gap-orb-3 px-orb-4 py-orb-2">
                    <Avatar
                      src={person()?.avatar_url ?? undefined}
                      name={nameOf(person())}
                      size={32}
                    />
                    <div class="min-w-0 flex-1">
                      <a
                        href={
                          person()?.person_id
                            ? personPath(person()!.person_id, props.workspaceId)
                            : `/u/${member.user_id}`
                        }
                        class={[
                          'block w-fit max-w-full truncate rounded-orb-xs text-orb-md font-medium text-orb-text hover:underline',
                          FOCUS,
                        ]}
                      >
                        {nameOf(person())}
                      </a>
                      <p class="truncate text-orb-sm text-orb-text-2">{person()?.email}</p>
                    </div>
                    <span class="shrink-0 text-orb-sm text-orb-text-2">
                      {member.role === 'admin' ? 'Team admin' : 'Member'}
                    </span>
                    <Show when={props.canManage()}>
                      {/* There all the time for a finger and a keyboard; a mouse
                          sees it on the row it is on. The room is always kept. */}
                      <span class="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-[:popover-open]:opacity-100 pointer-coarse:opacity-100">
                        <Menu
                          variant="ghost"
                          label={`Actions for ${nameOf(person())}`}
                          button={<Icon name="dots-three" />}
                          items={[
                            ...(member.role === 'member'
                              ? [
                                  {
                                    label: 'Make a team admin',
                                    disabled: offline(),
                                    onSelect: role('admin', 'Now a team admin'),
                                  },
                                ]
                              : props.isAdmin()
                                ? [
                                    {
                                      label: 'Make a normal member',
                                      disabled: offline(),
                                      onSelect: role('member', 'Now a member'),
                                    },
                                  ]
                                : []),
                            {
                              label: 'Remove from team…',
                              danger: true,
                              disabled: offline(),
                              onSelect: () =>
                                askFirst({
                                  title: `Remove ${nameOf(person())} from the team?`,
                                  body: 'They lose the board access this team gives them.',
                                  note: 'You can add them again.',
                                  action: 'Remove from team',
                                  run: () =>
                                    props.onAction(
                                      () =>
                                        removeTeamMember({
                                          teamId: props.teamId,
                                          userId: member.user_id,
                                        }),
                                      'Removed from the team',
                                    ),
                                }),
                            },
                          ]}
                        />
                      </span>
                    </Show>
                  </li>
                );
              }}
            </For>
          </ul>
        </Show>
      </section>
    </PanelBoundary>
  );
}
