// Who may open the board: its people, its teams, and who may let others in.
import type { JSX } from '@solidjs/web';
import { For, Show } from 'solid-js';

import { askFirst } from '../../../lib/confirm';
import { errorMessage } from '../../../lib/error-message';
import { setBoardTeamAccess } from '../../../lib/teams';
import { useOffline } from '../../../lib/use-offline';
import type { Member, WorkspaceDetail } from '../../../lib/workspaces';
import { Avatar } from '../../Avatar';
import { OfflineNote } from '../../OfflineNote';
import { Switch } from '../../ui/Choice';
import { Icon } from '../../ui/Icon';
import { SectionTitle } from '../../ui/SectionTitle';
import { Select } from '../../ui/Select';

export type Access = 'edit' | 'view' | null;

const OPTIONS = [
  { value: '', label: 'None' },
  { value: 'view', label: 'View' },
  { value: 'edit', label: 'Write' },
];
const labelOf = (access: Access) =>
  OPTIONS.find((option) => option.value === (access ?? ''))!.label;

/** One person or team and what they may do here. */
function AccessRow(props: {
  lead: JSX.Element;
  name: string;
  hint: string;
  access: Access;
  /** Where it cannot be changed: why. */
  fixed?: string | null;
  onChange: (access: Access) => void;
  boardName: string;
}) {
  const offline = useOffline();
  /** Taking access away asks first; giving or changing it does not. "None"
   *  that is already chosen does nothing: the list may still be the copy saved
   *  on this device, and must not take away what it does not show. */
  const change = (next: Access) => {
    if (next !== null) return props.onChange(next);
    if (props.access === null) return;
    askFirst({
      title: `Remove access for ${props.name}?`,
      body: `They can no longer open “${props.boardName}”, unless they have access another way.`,
      note: 'You can give it again.',
      action: 'Remove access',
      run: () => props.onChange(null),
    });
  };
  return (
    <li class="flex min-h-11 items-center gap-orb-2 py-orb-1">
      {props.lead}
      <span class="min-w-0 flex-1">
        <span class="block truncate text-orb-md text-orb-text">{props.name}</span>
        <span class="block truncate text-orb-sm text-orb-text-2">{props.hint}</span>
      </span>
      <Show
        when={!props.fixed}
        fallback={
          <span class="px-orb-2 text-orb-md text-orb-text-2" title={props.fixed ?? undefined}>
            {labelOf(props.access)}
          </span>
        }
      >
        <Select
          quiet
          aria-label={`Access for ${props.name}`}
          disabled={offline()}
          value={props.access ?? ''}
          options={OPTIONS}
          onChange={(value) => change((value || null) as Access)}
        />
      </Show>
    </li>
  );
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

export function BoardAccess(props: {
  boardId: string;
  boardName: string;
  isWsAdmin: boolean;
  accessDelegation: boolean;
  onToggleDelegation: (on: boolean) => void;
  detail: WorkspaceDetail;
  meId: string | null;
  onError: (message: string) => void;
  onTeamAccessChanged: (teamId: string, access: Access) => void;
  onEffectiveAccess: (member: Member) => Access;
  onIsGrantable: (member: Member) => boolean;
  onChangeAccess: (userId: string, access: Access) => void;
}) {
  const offline = useOffline();
  const fixedFor = (member: Member) => {
    if (!props.isWsAdmin) return 'Owners and admins of the workspace change this';
    if (props.onIsGrantable(member)) return null;
    return 'Always, through their role in the workspace or because it is their board';
  };
  const setTeam = (teamId: string, access: Access) => {
    void setBoardTeamAccess({ boardId: props.boardId, teamId, access })
      .then(() => props.onTeamAccessChanged(teamId, access))
      .catch((error: unknown) => {
        props.onError(errorMessage(error, 'Could not change team access'));
      });
  };
  const teamAccess = (teamId: string): Access =>
    (props.detail.teamAccess[props.boardId] ?? []).find((grant) => grant.teamId === teamId)
      ?.access ?? null;

  return (
    <>
      <section>
        <SectionTitle
          actions={
            <Show when={props.isWsAdmin}>
              <OfflineNote />
            </Show>
          }
        >
          Access on this board
        </SectionTitle>
        <p class="text-orb-sm text-orb-text-2">
          {props.isWsAdmin
            ? 'People start without access. A change reaches them at once.'
            : 'Only workspace owners and admins can change board access.'}
        </p>
        <ul class="mt-orb-1">
          <For each={props.detail.members}>
            {(member) => (
              <AccessRow
                lead={
                  <Avatar
                    userId={member.user_id}
                    src={member.avatar_url}
                    name={member.display_name}
                    email={member.email}
                    size="sm"
                  />
                }
                name={member.display_name ?? member.email ?? 'member'}
                hint={
                  member.role[0]!.toUpperCase() +
                  member.role.slice(1) +
                  (member.user_id === props.meId ? ' · you' : '')
                }
                access={props.onEffectiveAccess(member)}
                fixed={fixedFor(member)}
                boardName={props.boardName}
                onChange={(access) => props.onChangeAccess(member.user_id, access)}
              />
            )}
          </For>
        </ul>
      </section>

      <section>
        <SectionTitle>Team access</SectionTitle>
        <Show
          when={props.detail.teams.length > 0}
          fallback={
            <p class="text-orb-sm text-orb-text-2">
              No teams yet. They are made on the workspace’s People page.
            </p>
          }
        >
          <p class="text-orb-sm text-orb-text-2">Everyone in the team gets what the team has.</p>
          <ul class="mt-orb-1">
            <For each={props.detail.teams}>
              {(team) => (
                <AccessRow
                  lead={
                    <span class="flex size-7 shrink-0 items-center justify-center rounded-orb-full bg-orb-bg-2 text-orb-text-2">
                      <Icon name="users" />
                    </span>
                  }
                  name={`@${team.name}`}
                  hint={plural(team.members.length, 'member')}
                  access={teamAccess(team.id)}
                  fixed={
                    props.isWsAdmin ||
                    team.members.some(
                      (member) => member.user_id === props.meId && member.role === 'admin',
                    )
                      ? null
                      : 'Admins of the team or the workspace change this'
                  }
                  boardName={props.boardName}
                  onChange={(access) => setTeam(team.id, access)}
                />
              )}
            </For>
          </ul>
        </Show>
      </section>

      {/* The switch is owners/admins only (enforced server-side too). Members
          get one status line and none of the switch's labelling, which reads as
          a statement of fact without the switch (#115). */}
      <section>
        <SectionTitle
          actions={
            <Show when={props.isWsAdmin}>
              <OfflineNote />
            </Show>
          }
        >
          Mention access
        </SectionTitle>
        <Show
          when={props.isWsAdmin}
          fallback={
            <p class="text-orb-sm text-orb-text-2">
              Members can grant access: {props.accessDelegation ? 'on' : 'off'} — set by workspace
              owners and admins.
            </p>
          }
        >
          <Switch
            label="Anyone with access can grant board access"
            checked={props.accessDelegation}
            disabled={offline()}
            onChange={props.onToggleDelegation}
          />
          <p class="mt-orb-1 text-orb-sm text-orb-text-2">
            When someone is mentioned who can’t see this board,{' '}
            {props.accessDelegation
              ? 'the author can let them in directly.'
              : 'the author can only ask an owner or admin.'}
          </p>
        </Show>
      </section>
    </>
  );
}
