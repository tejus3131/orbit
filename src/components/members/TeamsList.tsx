// The workspace's teams: each row opens the team's page. Admins create,
// deactivate (saying which boards lose access first) and reinstate.
//
// Teams read the ENTITY STORE (#134 slice 3); the snapshot slices are the
// cold-paint fallback.
import { For, Show, createSignal } from 'solid-js';

import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Field, Input, Textarea } from '../ui/Input';
import { Menu } from '../ui/Popover';
import { EmptyState } from '../ui/States';
import { Surface } from '../ui/Surface';
import { FOCUS } from '../ui/styles';
import { createTeam, deleteTeam, reinstateTeam } from '../../lib/teams';
import type { Member, TeamView, WorkspaceDetail } from '../../lib/workspaces';
import { useEntities } from '../../lib/entity-store';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { showToast } from '../../lib/toasts';
import { teamPath } from '../../lib/nav/addresses';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function TeamsList(props: {
  workspaceId: string;
  teams: TeamView[];
  deactivatedTeams: WorkspaceDetail['deactivatedTeams'];
  members: Member[];
  boards: WorkspaceDetail['boards'];
  teamAccess: WorkspaceDetail['teamAccess'];
  isAdmin: () => boolean;
  /** The create-team dialog is opened by the page's header. */
  creating: boolean;
  onCreate: () => void;
  onCreateClose: () => void;
  /** Apply a team op locally and mirror it on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  const offline = useOffline();
  const entities = useEntities();
  const teams = () => {
    const stored = entities.teamsOfWorkspace(props.workspaceId);
    if (stored.length === 0) return props.teams;
    return stored.map((team) => ({ ...team, members: entities.teamMembersOf(team.id) }));
  };
  const personOf = (userId: string) =>
    entities.memberById(userId) ?? props.members.find((m) => m.user_id === userId);

  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [retiring, setRetiring] = createSignal<{ id: string; name: string } | null>(null);
  const [showDeactivated, setShowDeactivated] = createSignal(false);

  const losing = () =>
    props.boards.filter((board) =>
      props.teamAccess[board.id]?.some((grant) => grant.teamId === retiring()?.id),
    );

  const closeCreate = () => {
    setName('');
    setDescription('');
    setError(null);
    props.onCreateClose();
  };

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    const teamName = name().trim();
    const about = description().trim();
    if (!teamName || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createTeam({
        workspaceId: props.workspaceId,
        name: teamName,
        description: about,
      });
      props.onRelayTeamOp({
        kind: 'team-created',
        teamId: created.id,
        name: teamName,
        description: about,
      });
      showToast({ message: `Team “${teamName}” created — you're its admin` });
      closeCreate();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not create the team'));
    } finally {
      setBusy(false);
    }
  };

  const run = async (action: () => Promise<unknown>, ok: string, relay: () => void) => {
    try {
      await action();
      relay();
      showToast({ message: ok });
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Something went wrong'), tone: 'danger' });
    }
  };

  const deactivate = () => {
    const team = retiring();
    if (!team) return;
    setRetiring(null);
    void run(
      () => deleteTeam(team.id),
      `@${team.name} deactivated`,
      () => props.onRelayTeamOp({ kind: 'team-deleted', teamId: team.id }),
    );
  };

  return (
    <>
      <Show
        when={teams().length > 0}
        fallback={
          <EmptyState
            icon="users"
            title="No teams yet"
            body="A team lets you mention several people and give them board access at once."
            action={
              <Show when={props.isAdmin()}>
                <Button disabled={offline()} onClick={() => props.onCreate()}>
                  New team
                </Button>
              </Show>
            }
          />
        }
      >
        <Surface>
          <ul class="divide-y divide-orb-line">
            <For each={teams()}>
              {(team) => (
                <li class="flex items-center gap-orb-2 pr-orb-3 hover:bg-orb-bg-2">
                  <a
                    href={teamPath(team.id, props.workspaceId)}
                    class={['flex min-w-0 flex-1 items-center gap-orb-3 px-orb-4 py-orb-3', FOCUS]}
                  >
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-orb-md font-medium">@{team.name}</span>
                      <span class="block truncate text-orb-sm text-orb-text-2">
                        {team.members.length} member{team.members.length === 1 ? '' : 's'}
                        {team.description ? ` · ${team.description}` : ''}
                      </span>
                    </span>
                    <span class="hidden shrink-0 -space-x-1 sm:flex" aria-hidden="true">
                      <For each={team.members.slice(0, 4)}>
                        {(member) => (
                          <span class="rounded-orb-full ring-2 ring-orb-surface">
                            <Avatar
                              src={personOf(member.user_id)?.avatar_url ?? undefined}
                              name={personOf(member.user_id)?.display_name ?? 'Former member'}
                            />
                          </span>
                        )}
                      </For>
                    </span>
                  </a>
                  <Show when={props.isAdmin()}>
                    <Menu
                      variant="ghost"
                      label={`Actions for @${team.name}`}
                      button={<Icon name="dots-three" />}
                      items={[
                        {
                          label: 'Deactivate team…',
                          icon: 'trash',
                          danger: true,
                          disabled: offline(),
                          onSelect: () => setRetiring({ id: team.id, name: team.name }),
                        },
                      ]}
                    />
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Surface>
      </Show>

      {/* Deactivated teams are kept so old mentions still resolve. */}
      <Show when={props.deactivatedTeams.length > 0}>
        <div class="mt-orb-3">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showDeactivated() ? 'true' : 'false'}
            onClick={() => setShowDeactivated(!showDeactivated())}
          >
            <Icon name={showDeactivated() ? 'caret-down' : 'caret-right'} />
            {props.deactivatedTeams.length} deactivated
          </Button>
          <Show when={showDeactivated()}>
            <ul class="mt-orb-2 flex flex-col gap-orb-1">
              <For each={props.deactivatedTeams}>
                {(team) => (
                  <li class="flex items-center justify-between gap-orb-3 px-orb-4 text-orb-md text-orb-text-2">
                    <span class="truncate">@{team.name}</span>
                    <Show when={props.isAdmin()}>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={offline()}
                        onClick={() =>
                          void run(
                            () => reinstateTeam(team.id),
                            `@${team.name} reinstated — add its members again`,
                            () =>
                              props.onRelayTeamOp({
                                kind: 'team-created',
                                teamId: team.id,
                                name: team.name,
                                description: '',
                              }),
                          )
                        }
                      >
                        Reinstate
                      </Button>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>

      <Dialog open={props.creating} title="New team" onClose={closeCreate}>
        <form class="flex flex-col gap-orb-3" onSubmit={create}>
          <Field label="Name">
            <Input maxlength="60" placeholder="Backend, Design…" value={name()} onInput={setName} />
          </Field>
          <Field label="Description (optional)">
            <Textarea
              rows={2}
              maxlength="500"
              placeholder="What does this team do?"
              value={description()}
              onInput={setDescription}
            />
          </Field>
          <Show when={error()}>
            <p role="alert" class="text-orb-sm text-orb-danger">
              {error()}
            </p>
          </Show>
          <div class="flex justify-end">
            <Button type="submit" busy={busy()} disabled={!name().trim() || offline()}>
              {busy() ? 'Creating…' : 'Create team'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={retiring() !== null}
        title={`Deactivate @${retiring()?.name ?? ''}?`}
        onClose={() => setRetiring(null)}
        actions={
          <>
            <Button variant="ghost" onClick={() => setRetiring(null)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={offline()} onClick={deactivate}>
              Deactivate
            </Button>
          </>
        }
      >
        <p>
          {losing().length === 0
            ? 'It gives access to no boards. Its members leave the team.'
            : `Its members lose the access it gives to: ${losing()
                .map((board) => board.name)
                .join(', ')}.`}
        </p>
        <p class="mt-orb-2 text-orb-text-2">You can reinstate it later.</p>
      </Dialog>
    </>
  );
}
