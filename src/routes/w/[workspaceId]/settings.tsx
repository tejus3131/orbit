// `/w/:ws/settings`: the workspace's name, rules, retired boards, leaving
// and deleting. A wiring route over the same engine as the people page.
import { Title } from '@solidjs/meta';
import type { RouteProps } from '@solidjs/router';
import { Show } from 'solid-js';

import { Page } from '../../../components/frame/Page';
import { BoardCreationPolicy } from '../../../components/members/BoardCreationPolicy';
import { DangerZone } from '../../../components/members/DangerZone';
import { InviteAllowlist } from '../../../components/members/InviteAllowlist';
import { LeaveWorkspace } from '../../../components/members/LeaveWorkspace';
import { RetiredBoards } from '../../../components/members/RetiredBoards';
import { WorkspaceColours } from '../../../components/members/WorkspaceColours';
import { WorkspaceName } from '../../../components/members/WorkspaceName';
import { createMembersSync } from '../../../components/members/route/create-members-sync';
import { OfflineNote } from '../../../components/OfflineNote';
import { PanelBoundary } from '../../../components/PanelBoundary';
import { Skeleton } from '../../../components/ui/Feedback';
import { brand } from '../../../lib/brand';

export default function SettingsPage(props: RouteProps<'/w/:workspaceId/settings'>) {
  const sync = createMembersSync(props);

  return (
    <Page width="2xl">
      <Title>Workspace settings - {brand.name}</Title>
      <PanelBoundary name="members" route="ws-settings">
        <Show
          when={sync.detail()}
          fallback={
            <div class="flex flex-col gap-orb-3" role="status" aria-label="Loading settings">
              <Skeleton class="h-8 w-40" />
              <Skeleton class="h-24 w-full" />
            </div>
          }
        >
          {(data) => (
            <>
              <h1 class="text-orb-xl font-semibold">Settings</h1>
              <p class="text-orb-sm text-orb-text-2">
                {data().workspace.name} · you are {data().myRole} <OfflineNote />
              </p>

              <WorkspaceName
                workspaceId={props.params.workspaceId}
                name={data().workspace.name}
                isOwner={data().myRole === 'owner'}
              />
              <WorkspaceColours
                workspaceId={props.params.workspaceId}
                isOwner={data().myRole === 'owner'}
              />
              <BoardCreationPolicy
                workspaceId={props.params.workspaceId}
                boardCreation={data().workspace.board_creation}
                isOwner={data().myRole === 'owner'}
                onRelayTeamOp={sync.relayTeamOp}
              />
              <InviteAllowlist
                workspaceId={props.params.workspaceId}
                inviteDomains={data().workspace.invite_domains}
                isOwner={data().myRole === 'owner'}
                onRelayTeamOp={sync.relayTeamOp}
              />
              <RetiredBoards
                boards={data().retiredBoards}
                admin={sync.isAdmin()}
                onRelay={sync.relayTeamOp}
              />
              <Show when={data().myRole !== 'owner' && sync.me()}>
                {(me) => (
                  <LeaveWorkspace
                    workspaceId={props.params.workspaceId}
                    workspaceName={data().workspace.name}
                    meId={me().id}
                    onRunOp={sync.runOp}
                  />
                )}
              </Show>
              <Show when={data().myRole === 'owner'}>
                <DangerZone
                  workspaceId={props.params.workspaceId}
                  workspaceName={data().workspace.name}
                />
              </Show>
            </>
          )}
        </Show>
      </PanelBoundary>
    </Page>
  );
}
