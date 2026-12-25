// `/w/:ws/people`: members, teams and pending invites. A wiring route (L5
// rule 6): the engine and relay live in components/members/route/, the tabs'
// panels in components/members/. The tab is part of the address, so back and
// refresh return to it.
import { Title } from '@solidjs/meta';
import { useSearchParams, type RouteProps } from '@solidjs/router';
import { Match, Show, Switch, createSignal } from 'solid-js';

import { brand } from '../../../lib/brand';
import { useEntities } from '../../../lib/entity-store';
import { useOffline } from '../../../lib/use-offline';
import { showToast } from '../../../lib/toasts';
import { Page } from '../../../components/frame/Page';
import { OfflineNote } from '../../../components/OfflineNote';
import { PanelBoundary } from '../../../components/PanelBoundary';
import { Button } from '../../../components/ui/Button';
import { Skeleton } from '../../../components/ui/Feedback';
import { Icon } from '../../../components/ui/Icon';
import { Tabs } from '../../../components/ui/Tabs';
import { createMembersSync } from '../../../components/members/route/create-members-sync';
import { InviteDialog } from '../../../components/members/InviteDialog';
import { MembersList } from '../../../components/members/MembersList';
import { PendingInvites } from '../../../components/members/PendingInvites';
import { TeamsList } from '../../../components/members/TeamsList';

const CHANGES = ['owner', 'admin', 'member', 'remove'] as const;

const failed = (message: string | null) => {
  if (message) showToast({ message, tone: 'danger' });
};

export default function PeoplePage(props: RouteProps<'/w/:workspaceId/people'>) {
  const sync = createMembersSync(props);
  const entities = useEntities();
  const offline = useOffline();
  const [search, setSearch] = useSearchParams<{ tab?: string; person?: string; change?: string }>();
  const [inviting, setInviting] = createSignal(false);
  const [creating, setCreating] = createSignal(false);

  const tab = () =>
    search.tab === 'teams' || (search.tab === 'invites' && sync.isAdmin()) ? search.tab : 'members';
  /** A role or removal prepared in an AI app's panel: the list asks about it. */
  const asked = () => {
    const change = CHANGES.find((one) => one === search.change);
    return search.person && change ? { personId: search.person, change } : null;
  };
  const count = (stored: unknown[], slice: unknown[]) => stored.length || slice.length;

  return (
    <Page width="3xl">
      <Title>People - {brand.name}</Title>
      {/* The page's one panel boundary (card #118): a roster failure stays on the page. */}
      <PanelBoundary name="members" route="members">
        <Show
          when={sync.detail()}
          fallback={
            <div class="flex flex-col gap-orb-3" role="status" aria-label="Loading people">
              <Skeleton class="h-8 w-40" />
              <Skeleton class="h-14 w-full" />
              <Skeleton class="h-14 w-full" />
            </div>
          }
        >
          {(data) => (
            <>
              <div class="mb-orb-4 flex flex-wrap items-center justify-between gap-orb-3">
                <div>
                  <h1 class="text-orb-xl font-semibold">People</h1>
                  <p class="text-orb-sm text-orb-text-2">
                    {data().workspace.name} <OfflineNote />
                  </p>
                </div>
                <div class="flex gap-orb-2">
                  <Show when={sync.isAdmin() && tab() === 'teams'}>
                    <Button
                      variant="secondary"
                      disabled={offline()}
                      onClick={() => setCreating(true)}
                    >
                      <Icon name="plus" />
                      New team
                    </Button>
                  </Show>
                  <Show when={sync.isAdmin()}>
                    <Button disabled={offline()} onClick={() => setInviting(true)}>
                      Invite people
                    </Button>
                  </Show>
                </div>
              </div>

              <Tabs
                label="People"
                value={tab()}
                onChange={(id) =>
                  setSearch({ tab: id === 'members' ? undefined : id }, { replace: true })
                }
                tabs={[
                  {
                    id: 'members',
                    label: 'Members',
                    count: count(
                      entities.membersOfWorkspace(props.params.workspaceId),
                      data().members,
                    ),
                  },
                  {
                    id: 'teams',
                    label: 'Teams',
                    count: count(entities.teamsOfWorkspace(props.params.workspaceId), data().teams),
                  },
                  ...(sync.isAdmin()
                    ? [{ id: 'invites', label: 'Invites', count: data().invites.length }]
                    : []),
                ]}
              >
                <Switch>
                  <Match when={tab() === 'members'}>
                    <MembersList
                      workspaceId={props.params.workspaceId}
                      workspaceName={data().workspace.name}
                      members={data().members}
                      meId={sync.me()?.id ?? null}
                      isAdmin={sync.isAdmin}
                      isOwner={sync.isOwner}
                      asked={asked()}
                      onAsked={() =>
                        setSearch({ person: undefined, change: undefined }, { replace: true })
                      }
                      onError={failed}
                      onRunOp={sync.runOp}
                    />
                  </Match>
                  <Match when={tab() === 'teams'}>
                    <TeamsList
                      workspaceId={props.params.workspaceId}
                      teams={data().teams}
                      deactivatedTeams={data().deactivatedTeams}
                      members={data().members}
                      boards={data().boards}
                      teamAccess={data().teamAccess}
                      isAdmin={sync.isAdmin}
                      creating={creating()}
                      onCreate={() => setCreating(true)}
                      onCreateClose={() => setCreating(false)}
                      onRelayTeamOp={sync.relayTeamOp}
                    />
                  </Match>
                  <Match when={tab() === 'invites'}>
                    <PendingInvites
                      workspaceId={props.params.workspaceId}
                      invites={data().invites}
                      onRunOp={sync.runOp}
                      onRelayInvite={sync.relayInvite}
                    />
                  </Match>
                </Switch>
              </Tabs>

              <InviteDialog
                open={inviting()}
                onClose={() => setInviting(false)}
                workspaceId={props.params.workspaceId}
                inviteDomains={data().workspace.invite_domains}
                onRelayInvite={sync.relayInvite}
              />
            </>
          )}
        </Show>
      </PanelBoundary>
    </Page>
  );
}
