// A person: who they are and whether they are around, the teams you share,
// and (inside a workspace) their unfinished cards you can see.
// Offline (#261): the read serves what is saved on this device; when nothing
// was saved it says it needs a connection — never "you don't share a
// workspace", which is only ever the SERVER's answer.
import { Page } from '../frame/Page';
import { Title } from '@solidjs/meta';
import { For, Show, Switch, Match, createEffect, createSignal } from 'solid-js';

import { EntityHeader } from '../members/EntityHeader';
import { OfflineNote } from '../OfflineNote';
import { Avatar } from '../ui/Avatar';
import { EntityChip } from '../ui/EntityChip';
import { Skeleton } from '../ui/Feedback';
import { EmptyState, ErrorState } from '../ui/States';
import { Surface } from '../ui/Surface';
import { FOCUS } from '../ui/styles';
import { boardPath, teamPath } from '../../lib/nav/addresses';
import { namePage } from '../../lib/nav/page-name';
import { MembershipWatch } from '../MembershipWatch';
import { userProfile, type PublicProfile } from '../../lib/profile-view';
import { isNetworkFailure } from '../../lib/errors/network';
import { useOffline } from '../../lib/use-offline';
import { brand } from '../../lib/brand';

/** What the read left the page with: the server's answer (a profile, or
 *  its honest "not visible" null), or a failure the network owns. */
type Load =
  | { kind: 'loading' }
  | { kind: 'loaded'; profile: PublicProfile | null }
  | { kind: 'unreachable' }
  | { kind: 'failed' };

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

  const shared = (person: PublicProfile) =>
    person.teams.filter((team) => !props.workspaceId || team.workspaceId === props.workspaceId);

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
    <Page width="3xl">
      <MembershipWatch />
      <Title>{`${shownName() ?? 'Profile'} - ${brand.name}`}</Title>
      <Switch>
        <Match when={load().kind === 'loading'}>
          <div class="flex flex-col gap-orb-3" role="status" aria-label="Loading profile">
            <Skeleton class="h-16 w-64" />
            <Skeleton class="h-14 w-full" />
          </div>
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
                    size={32}
                  />
                }
                title={nameOf(person())}
              >
                <Show when={person().email}>
                  <p class="truncate">{person().email}</p>
                </Show>
                <Show when={person().status}>
                  {(status) => (
                    <p>
                      {status().emoji} {status().label}
                      <Show when={status().dnd}> · Do not disturb</Show>
                    </p>
                  )}
                </Show>
                <OfflineNote />
              </EntityHeader>

              <Show when={props.personId}>
                <section class="mb-orb-5">
                  <h2 class="mb-orb-2 text-orb-md font-semibold">Open cards</h2>
                  <Show
                    when={person().openCards.length > 0}
                    fallback={<p class="text-orb-md text-orb-text-2">No open cards you can see.</p>}
                  >
                    <Surface>
                      <ul class="divide-y divide-orb-line">
                        <For each={person().openCards}>
                          {(card) => (
                            <li class="hover:bg-orb-bg-2">
                              <a
                                href={`${boardPath(card.boardId, props.workspaceId)}?card=${card.id}`}
                                class={[
                                  'grid grid-cols-[auto_1fr] items-baseline gap-x-orb-2 px-orb-4 py-orb-3 sm:grid-cols-[auto_1fr_auto]',
                                  FOCUS,
                                ]}
                              >
                                <span class="text-orb-sm tabular-nums text-orb-text-3">
                                  {card.number ? `#${card.number}` : ''}
                                </span>
                                <span class="line-clamp-2 text-orb-md">{card.title}</span>
                                <span class="col-start-2 text-orb-sm text-orb-text-2 sm:col-start-auto">
                                  {card.boardName}
                                </span>
                              </a>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Surface>
                    <Show when={person().openCards.length === 50}>
                      <p class="mt-orb-2 text-orb-sm text-orb-text-2">
                        The first 50, most recently updated.
                      </p>
                    </Show>
                  </Show>
                </section>
              </Show>

              <section>
                <h2 class="mb-orb-2 text-orb-md font-semibold">Teams you share</h2>
                <Show
                  when={shared(person()).length > 0}
                  fallback={<p class="text-orb-md text-orb-text-2">No shared teams.</p>}
                >
                  <ul class="flex flex-wrap gap-orb-2">
                    <For each={shared(person())}>
                      {(team) => (
                        <li>
                          <EntityChip
                            entity={{ kind: 'team', label: team.teamName }}
                            href={teamPath(team.teamId, team.workspaceId)}
                          />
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
    </Page>
  );
}
