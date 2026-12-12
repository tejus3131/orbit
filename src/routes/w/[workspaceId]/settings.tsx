// `/w/:ws/settings`: the workspace's name, rules, retired boards and the
// danger zone. A wiring route over the same engine as the people page.
import { Title } from '@solidjs/meta';
import type { RouteProps } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { Page } from '../../../components/frame/Page';
import { BoardCreationPolicy } from '../../../components/members/BoardCreationPolicy';
import { DangerZone } from '../../../components/members/DangerZone';
import { InviteAllowlist } from '../../../components/members/InviteAllowlist';
import { MembersHeader } from '../../../components/members/MembersHeader';
import { MembersNotices } from '../../../components/members/MembersNotices';
import { RetiredBoards } from '../../../components/members/RetiredBoards';
import { createMembersSync } from '../../../components/members/route/create-members-sync';
import { PanelBoundary } from '../../../components/PanelBoundary';
import { brand } from '../../../lib/brand';

export default function SettingsPage(props: RouteProps<'/w/:workspaceId/settings'>) {
  const sync = createMembersSync(props);
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);

  return (
    <Page>
      <Title>Workspace settings - {brand.name}</Title>
      <PanelBoundary name="members" route="ws-settings">
        <Show when={sync.detail()} fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}>
          {(data) => (
            <>
              <MembersHeader
                workspaceId={props.params.workspaceId}
                subtitle="Workspace settings"
                workspace={data().workspace}
                myRole={data().myRole}
                meId={sync.me()?.id ?? null}
                onError={setError}
                onNotice={setNotice}
                onRunOp={sync.runOp}
              />

              <MembersNotices error={error} notice={notice} />

              <InviteAllowlist
                workspaceId={props.params.workspaceId}
                inviteDomains={data().workspace.invite_domains}
                myRole={data().myRole}
                onError={setError}
                onNotice={setNotice}
                onRelayTeamOp={sync.relayTeamOp}
              />

              <BoardCreationPolicy
                workspaceId={props.params.workspaceId}
                boardCreation={data().workspace.board_creation}
                myRole={data().myRole}
                onError={setError}
                onNotice={setNotice}
                onRelayTeamOp={sync.relayTeamOp}
              />

              <RetiredBoards
                boards={data().retiredBoards}
                admin={sync.isAdmin()}
                onRelay={sync.relayTeamOp}
              />

              <DangerZone
                workspaceId={props.params.workspaceId}
                workspaceName={data().workspace.name}
                myRole={data().myRole}
                onError={setError}
              />
            </>
          )}
        </Show>
      </PanelBoundary>
    </Page>
  );
}
