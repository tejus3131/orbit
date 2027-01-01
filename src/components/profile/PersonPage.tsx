// A person: who they are and whether they are around, their unfinished cards
// you can see (inside a workspace), and the teams and workspaces you share.
// Offline (#261): the read serves what is saved on this device; when nothing
// was saved it says it needs a connection — never "you don't share a
// workspace", which is only ever the SERVER's answer.
import { Page } from '../frame/Page';
import { Title } from '@solidjs/meta';
import { Show, Switch, Match, createEffect, createSignal } from 'solid-js';

import { EntityHeader, EntityLoading } from '../members/EntityHeader';
import { EntityColumns, SideList } from '../members/EntityPage';
import { OpenCards } from '../members/OpenCards';
import { OfflineNote } from '../OfflineNote';
import { Avatar } from '../ui/Avatar';
import { EmptyState, ErrorState } from '../ui/States';
import { momentLabel } from '../status/clear-after';
import { PersonActions } from './PersonActions';
import { teamPath, workspacePath } from '../../lib/nav/addresses';
import { namePage } from '../../lib/nav/page-name';
import { MembershipWatch } from '../MembershipWatch';
import { userProfile, type PublicProfile } from '../../lib/profile-view';
import { isNetworkFailure } from '../../lib/errors/network';
import { useOffline } from '../../lib/use-offline';
import { brand } from '../../lib/brand';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const;

/** What the read left the page with: the server's answer (a profile, or
 *  its honest "not visible" null), or a failure the network owns. */
type Load =
  | { kind: 'loading' }
  | { kind: 'loaded'; profile: PublicProfile | null }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

/** What you have in common: teams, and the workspaces you are both in. */
function Shared(props: { person: PublicProfile; workspaceId?: string }) {
  const teams = () =>
    props.person.teams.filter(
      (team) => !props.workspaceId || team.workspaceId === props.workspaceId,
    );
  // A copy saved by an older version has none.
  const workspaces = () => props.person.workspaces ?? [];
  return (
    <div class="flex flex-col gap-orb-5">
      <SideList
        title="Teams"
        rows={teams().map((team) => ({
          id: team.teamId,
          label: `@${team.teamName}`,
          detail: team.role === 'admin' ? 'Team admin' : '',
          href: teamPath(team.teamId, team.workspaceId),
        }))}
        empty="No teams."
      />
      <Show when={workspaces().length > 0}>
        <SideList
          title="Workspaces you share"
          rows={workspaces().map((workspace) => ({
            id: workspace.id,
            label: workspace.name,
            detail: ROLE_LABEL[workspace.role],
            href: workspacePath(workspace.id),
          }))}
          empty=""
        />
      </Show>
    </div>
  );
}

export function PersonPage(props: {
  userId: string;
  /** `/p/:person` is a person in one workspace: only its teams show. */
  workspaceId?: string;
  /** Their person team there, for their open cards. */
  personId?: string;
}) {
  const offline = useOffline();
  const [load, setLoad] = createSignal<Load>({ kind: 'loading' });

  // Only the newest read may paint: an older one can answer after the
  // page moved to another person.
  let latest = 0;
  const read = (userId: string, personId?: string) => {
    const turn = ++latest;
    setLoad({ kind: 'loading' });
    void userProfile(userId, personId)
      .then((profile) => {
        if (turn === latest) setLoad({ kind: 'loaded', profile });
      })
      .catch((error: unknown) => {
        // A transport failure is the network's word — "needs a
        // connection", never a claim about sharing. Any other failure
        // is a read that didn't answer, which Try again owns.
        if (turn !== latest) return;
        setLoad(isNetworkFailure(error) ? { kind: 'unreachable' } : { kind: 'failed' });
      });
  };

  // The offline verdict rides the compute: the load re-runs by itself
  // the moment the connection returns (the connection page's pattern).
  createEffect(
    () => [props.userId, props.personId, offline()] as const,
    ([userId, personId]) => read(userId, personId),
  );

  const roleHere = (person: PublicProfile) => {
    const here = person.workspaces?.find((workspace) => workspace.id === props.workspaceId);
    return here ? ROLE_LABEL[here.role] : null;
  };

  const retry = () => read(props.userId, props.personId);

  /** The profile once the read answered — null is the server's honest
   *  "not visible"; undefined means it hasn't answered yet. */
  const answered = (): PublicProfile | null | undefined => {
    const state = load();
    return state.kind === 'loaded' ? state.profile : undefined;
  };

  const nameOf = (person: PublicProfile) => person.display_name ?? person.email ?? 'Someone';
  const shownName = () => {
    const person = answered();
    return person ? nameOf(person) : null;
  };
  namePage(
    () => props.personId ?? props.userId,
    () => shownName(),
  );

  return (
    <Page width="4xl">
      <MembershipWatch />
      <Title>{`${shownName() ?? 'Profile'} - ${brand.name}`}</Title>
      <Switch>
        <Match when={load().kind === 'loading'}>
          <EntityLoading label="Loading profile" round />
        </Match>
        <Match when={load().kind === 'unreachable'}>
          <EmptyState
            icon="wifi-slash"
            title="Offline — this profile needs a connection to open."
          />
        </Match>
        <Match when={load().kind === 'failed'}>
          <ErrorState
            title="Couldn't load this profile"
            body="The read didn't answer."
            onRetry={retry}
          />
        </Match>
        <Match when={answered() === null}>
          <EmptyState
            icon="user"
            title="No visible profile"
            body="You don't share a workspace with this person."
          />
        </Match>
        <Match when={answered()}>
          {(person) => (
            <>
              <EntityHeader
                picture={
                  <Avatar
                    name={nameOf(person())}
                    src={person().avatar_url ?? undefined}
                    size={64}
                  />
                }
                title={nameOf(person())}
                actions={
                  <PersonActions
                    person={person()}
                    personId={props.personId}
                    workspaceId={props.workspaceId}
                  />
                }
              >
                <Show when={person().status}>
                  {(status) => (
                    <p class="text-orb-text">
                      {[status().emoji, status().label ?? 'Busy'].filter(Boolean).join(' ')}
                      <span class="text-orb-text-2">
                        {status().dnd ? ' · Do not disturb' : ''}
                        {status().clearAt ? ` · until ${momentLabel(status().clearAt!)}` : ''}
                      </span>
                    </p>
                  )}
                </Show>
                <p class="max-w-full truncate">
                  {[roleHere(person()), person().email].filter(Boolean).join(' · ')}
                </p>
                <OfflineNote />
              </EntityHeader>

              {/* Outside a workspace there are no cards to show. */}
              <Show when={props.personId} fallback={<Shared person={person()} />}>
                <EntityColumns side={<Shared person={person()} workspaceId={props.workspaceId} />}>
                  <OpenCards
                    cards={person().openCards}
                    workspaceId={props.workspaceId}
                    empty="No open cards you can see."
                  />
                </EntityColumns>
              </Show>
            </>
          )}
        </Match>
      </Switch>
    </Page>
  );
}
