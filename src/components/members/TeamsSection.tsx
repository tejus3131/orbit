// Extracted from the members route (card #137): the teams surface — the
// searchable team list with its member chips, decommission/reinstate, and
// the create-team modal. A panel is its own module so the route stays a
// wiring file (L5 rule 6).
//
// Teams read the ENTITY STORE (#134 slice 3): the team rows by
// workspace, each roster derived team → links → members (L2 rule 4),
// and each chip's person resolved memberById. The snapshot slices
// threaded as props are the fallback for the cold paint before the
// workspace detail has merged. Store first, snapshot fallback.
import { For, Show, createSignal } from 'solid-js';

import { Avatar } from '../Avatar';
import { createTeam, deleteTeam, reinstateTeam } from '../../lib/teams';
import { type Member, type TeamView, type WorkspaceRole } from '../../lib/workspaces';
import { useEntities } from '../../lib/entity-store';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function TeamsSection(props: {
  workspaceId: string;
  teams: TeamView[];
  deactivatedTeams: { id: string; name: string; deactivated_at: string }[];
  members: Member[];
  meId: string | null;
  isWsAdmin: () => boolean;
  myRole: WorkspaceRole | null;
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  /** Apply a team op locally and mirror it on the workspace relay. */
  onRelayTeamOp: (payload: WorkspaceOpPayload) => void;
}) {
  // Teams.
  // Team create/decommission/reinstate are server ops (the relay echo
  // retires them) — offline the controls say why, disabled. The team
  // list itself is cached and keeps rendering.
  const offline = useOffline();
  const entities = useEntities();
  // The store's teams (name-sorted) with rosters derived from the
  // membership links; the prop slice only when the store has no rows yet.
  const teams = () => {
    const stored = entities.teamsOfWorkspace(props.workspaceId);
    if (stored.length === 0) return props.teams;
    return stored.map((team) => ({ ...team, members: entities.teamMembersOf(team.id) }));
  };
  /** A team chip's person: the store row first, the prop slice fallback. */
  const personOf = (userId: string) =>
    entities.memberById(userId) ?? props.members.find((m) => m.user_id === userId);
  const [teamName, setTeamName] = createSignal('');
  const [teamDescription, setTeamDescription] = createSignal('');
  const [teamBusy, setTeamBusy] = createSignal(false);
  const [teamModal, setTeamModal] = createSignal(false);
  const [teamQuery, setTeamQuery] = createSignal('');
  const [showDeactivated, setShowDeactivated] = createSignal(false);

  /** May this viewer manage THIS team's members (ws admin or team admin)? */
  const canManageTeam = (team: { members: { user_id: string; role: string }[] }) =>
    props.isWsAdmin() || team.members.some((m) => m.user_id === props.meId && m.role === 'admin');

  const filteredTeams = () => {
    const q = teamQuery().trim().toLowerCase();
    return (teams() ?? []).filter((team) => !q || team.name.toLowerCase().includes(q));
  };

  const createTeamHere = async () => {
    const name = teamName().trim();
    if (!name || teamBusy()) return;
    setTeamBusy(true);
    props.onError(null);
    try {
      const created = await createTeam({
        workspaceId: props.workspaceId,
        name,
        description: teamDescription().trim(),
      });
      setTeamName('');
      setTeamDescription('');
      setTeamModal(false);
      props.onNotice(`Team “${name}” created — you're its admin`);
      props.onRelayTeamOp({
        kind: 'team-created',
        teamId: created.id,
        name,
        description: teamDescription().trim(),
      });
    } catch (cause) {
      props.onError(errorMessage(cause, 'Could not create the team'));
    } finally {
      setTeamBusy(false);
    }
  };

  const teamAction = async (action: () => Promise<unknown>, ok: string, relay?: () => void) => {
    props.onError(null);
    try {
      await action();
      props.onNotice(ok);
      relay?.();
    } catch (cause) {
      props.onError(errorMessage(cause, 'Something went wrong'));
    }
  };

  return (
    <>
      {/* ── teams ─────────────────────────────────────────────── */}
      <section class="mt-8">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
            Teams <OfflineNote />
          </h2>
          <div class="flex items-center gap-2">
            <input
              type="search"
              class="w-44 text-sm"
              placeholder="Search teams…"
              value={teamQuery()}
              onInput={(event) => setTeamQuery(event.currentTarget.value)}
            />
            <Show when={props.isWsAdmin()} fallback={<span />}>
              <button
                type="button"
                disabled={offline()}
                class="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                onClick={() => {
                  setTeamName('');
                  setTeamDescription('');
                  setTeamModal(true);
                }}
              >
                + New team
              </button>
            </Show>
          </div>
        </div>
        <p class="mb-3 mt-1 text-xs text-neutral-400">
          Grant a whole team access to a board from that board's settings. @team mentions notify
          every member — each with their own notification. Team admins manage their team's people.
        </p>
        <Show when={props.isWsAdmin()}>
          <p class="mb-3 -mt-2 text-xs font-medium text-violet-600 dark:text-violet-400">
            You're a workspace {props.myRole === 'owner' ? 'owner' : 'admin'} — you can create teams
            and manage every team's people.
          </p>
        </Show>

        <Show
          when={filteredTeams().length > 0}
          fallback={
            <p class="text-sm text-neutral-400">
              {teamQuery().trim()
                ? 'No teams match that search.'
                : props.isWsAdmin()
                  ? 'No teams yet — create the first one.'
                  : 'No teams yet.'}
            </p>
          }
        >
          <ul class="mt-2 flex flex-col gap-2">
            <For each={filteredTeams()}>
              {(team) => {
                const admins = () => team.members.filter((m) => m.role === 'admin');
                return (
                  <li class="group flex items-center gap-3 rounded-2xl border border-neutral-200 bg-white px-4 py-3 transition hover:border-indigo-300 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-indigo-700">
                    <a href={`/w/${props.workspaceId}/t/${team.id}`} class="min-w-0 flex-1">
                      <p class="truncate text-sm font-semibold">
                        @{team.name}
                        <Show when={team.description}>
                          <span class="ml-2 text-xs font-normal text-neutral-400">
                            {team.description}
                          </span>
                        </Show>
                      </p>
                      <p class="mt-0.5 text-xs text-neutral-400">
                        {team.members.length} member{team.members.length === 1 ? '' : 's'} ·{' '}
                        {admins().length} admin{admins().length === 1 ? '' : 's'}
                      </p>
                    </a>
                    <span class="flex -space-x-1.5">
                      <For each={team.members.slice(0, 4)}>
                        {(member) => {
                          const person = () => personOf(member.user_id);
                          return (
                            <span
                              class="rounded-full ring-2 ring-white dark:ring-neutral-900"
                              title={person()?.display_name ?? 'Former member'}
                            >
                              <Avatar
                                src={person()?.avatar_url}
                                name={person()?.display_name}
                                email={person()?.email}
                                size="sm"
                              />
                            </span>
                          );
                        }}
                      </For>
                    </span>
                    <Show when={props.isWsAdmin()}>
                      <button
                        type="button"
                        title="Decommission team (mentions keep working; members and access drop)"
                        disabled={offline()}
                        class="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-neutral-300 hover:bg-red-50 hover:text-red-500 disabled:opacity-50 dark:text-neutral-600 dark:hover:bg-red-950"
                        onClick={() =>
                          void teamAction(
                            () => deleteTeam(team.id),
                            `@${team.name} decommissioned`,
                            () => props.onRelayTeamOp({ kind: 'team-deleted', teamId: team.id }),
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
        </Show>

        {/* Decommissioned teams: kept so old mentions resolve. */}
        <Show when={props.deactivatedTeams.length > 0}>
          <div class="mt-3">
            <button
              type="button"
              class="flex items-center gap-1.5 text-xs font-medium text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
              onClick={() => setShowDeactivated(!showDeactivated())}
            >
              🗄️ {props.deactivatedTeams.length} decommissioned
              {showDeactivated() ? '▴' : '▾'}
            </button>
            <Show when={showDeactivated()}>
              <ul class="mt-2 flex flex-col gap-1.5">
                <For each={props.deactivatedTeams}>
                  {(team) => (
                    <li class="flex items-center justify-between gap-3 rounded-xl border border-dashed border-neutral-300 px-4 py-2 text-sm dark:border-neutral-700">
                      <span class="min-w-0 truncate text-neutral-500 dark:text-neutral-400">
                        @{team.name}
                        <span class="ml-2 text-xs text-neutral-400">
                          removed{' '}
                          {new Date(team.deactivated_at).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </span>
                      <Show when={props.isWsAdmin()}>
                        <button
                          type="button"
                          disabled={offline()}
                          class="shrink-0 rounded-lg border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-500 hover:border-indigo-400 hover:text-indigo-600 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-400"
                          onClick={() =>
                            void teamAction(
                              () => reinstateTeam(team.id),
                              `@${team.name} reinstated — add its members fresh`,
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
                        </button>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
      </section>

      {/* ── create-team modal ──────────────────────────────────── */}
      <Show when={teamModal()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/40 p-4"
          onClick={() => setTeamModal(false)}
        >
          <form
            class="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-neutral-900"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              void createTeamHere();
            }}
          >
            <h3 class="text-lg font-semibold">New team</h3>
            <label class="mt-4 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Name
            </label>
            <input
              class="mt-1 w-full"
              maxlength="60"
              placeholder="Backend, Design…"
              value={teamName()}
              onInput={(event) => setTeamName(event.currentTarget.value)}
            />
            <label class="mt-3 block text-xs font-semibold uppercase tracking-wider text-neutral-400">
              Description <span class="font-normal normal-case">(optional)</span>
            </label>
            <textarea
              class="mt-1 w-full"
              rows={2}
              maxlength="500"
              placeholder="What does this team do?"
              value={teamDescription()}
              onInput={(event) => setTeamDescription(event.currentTarget.value)}
            />
            <div class="mt-4 flex justify-end gap-2">
              <button
                type="button"
                class="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                onClick={() => setTeamModal(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!teamName().trim() || teamBusy() || offline()}
                class="rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {teamBusy() ? 'Creating…' : 'Create team'}
              </button>
            </div>
          </form>
        </div>
      </Show>
    </>
  );
}
