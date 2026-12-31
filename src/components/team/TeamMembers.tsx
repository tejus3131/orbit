// Who is on the team, their team role, and adding people. Role changes and
// removal sit in each row's menu.
import { For, Show, createSignal } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { Select } from '../ui/Select';
import { Surface } from '../ui/Surface';
import { FOCUS } from '../ui/styles';
import { askFirst } from '../../lib/confirm';
import { addTeamMember, removeTeamMember, setTeamMemberRole } from '../../lib/teams';
import { useOffline } from '../../lib/use-offline';
import { personPath } from '../../lib/nav/addresses';
import type { Member, TeamView } from '../../lib/workspaces';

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
  const [adding, setAdding] = createSignal('');
  const others = () =>
    props.workspaceMembers.filter((m) => !props.team?.members.some((t) => t.user_id === m.user_id));
  const nameOf = (member: Member | undefined) =>
    member?.display_name || member?.email || 'Former member';

  const add = (event: SubmitEvent) => {
    event.preventDefault();
    const userId = adding();
    if (!userId) return;
    setAdding('');
    props.onAction(() => addTeamMember({ teamId: props.teamId, userId }), 'Added to the team');
  };

  return (
    <PanelBoundary name="members" route="team">
      <Show when={props.canManage()}>
        <form class="mb-orb-3 flex gap-orb-2" onSubmit={add}>
          <Select
            aria-label="Add a member"
            disabled={offline()}
            value={adding()}
            options={[
              { value: '', label: 'Add someone to the team…' },
              ...others().map((m) => ({ value: m.user_id, label: nameOf(m) })),
            ]}
            onChange={setAdding}
          />
          <Button type="submit" variant="secondary" disabled={offline() || !adding()}>
            Add
          </Button>
        </form>
      </Show>
      <Surface>
        <ul class="divide-y divide-orb-line">
          <For each={props.team?.members}>
            {(member) => {
              const person = () => props.workspaceMembers.find((m) => m.user_id === member.user_id);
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
                <li class="flex flex-wrap items-center gap-x-orb-3 px-orb-4 py-orb-3 sm:flex-nowrap">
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
                      class={['block truncate font-medium hover:underline', FOCUS]}
                    >
                      {nameOf(person())}
                    </a>
                    <p class="truncate text-orb-sm text-orb-text-2">{person()?.email}</p>
                  </div>
                  <span class="order-1 w-full pl-11 text-orb-sm text-orb-text-2 sm:order-none sm:w-auto sm:pl-0">
                    {member.role === 'admin' ? 'Team admin' : 'Member'}
                  </span>
                  <Show when={props.canManage()}>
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
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Surface>
    </PanelBoundary>
  );
}
