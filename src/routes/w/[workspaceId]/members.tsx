// The members/settings page (card #137): a wiring route (L5 rule 6) —
// the engine, relay and op plumbing live in components/members/route/
// (the store mirror included, #134 slice 3); panels render from
// components/members/. This file composes them; it owns nothing but the
// wiring (and the page shell: title, the loading face and the notices).
import { Title } from '@solidjs/meta';
import type { RouteProps } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { brand } from '../../../lib/brand';
import { PanelBoundary } from '../../../components/PanelBoundary';
import { createMembersSync } from '../../../components/members/route/create-members-sync';
import { MembersHeader } from '../../../components/members/MembersHeader';
import { MembersNotices } from '../../../components/members/MembersNotices';
import { InviteSection } from '../../../components/members/InviteSection';
import { MembersList } from '../../../components/members/MembersList';
import { TeamsSection } from '../../../components/members/TeamsSection';
import { InviteAllowlist } from '../../../components/members/InviteAllowlist';
import { BoardCreationPolicy } from '../../../components/members/BoardCreationPolicy';
import { RetiredBoards } from '../../../components/members/RetiredBoards';
import { DangerZone } from '../../../components/members/DangerZone';

export default function MembersPage(props: RouteProps<'/w/:workspaceId/members'>) {
  const sync = createMembersSync(props);

  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);

  return (
    <main class="mx-auto max-w-3xl px-4 py-10">
      <Title>Members - {brand.name}</Title>
      {/* The page's one panel boundary (card #118): a roster failure stays on the page. */}
      <PanelBoundary name="members" route="members">
        <Show when={sync.detail()} fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}>
          {(data) => (
            <>
              <MembersHeader
                workspaceId={props.params.workspaceId}
                workspace={data().workspace}
                myRole={data().myRole}
                meId={sync.me()?.id ?? null}
                onError={setError}
                onNotice={setNotice}
                onRunOp={sync.runOp}
              />

              <MembersNotices error={error} notice={notice} />

              <InviteSection
                workspaceId={props.params.workspaceId}
                isAdmin={sync.isAdmin}
                invites={data().invites}
                onError={setError}
                onNotice={setNotice}
                onRunOp={sync.runOp}
                onRelayInvite={sync.relayInvite}
              />

              <MembersList
                workspaceId={props.params.workspaceId}
                members={data().members}
                meId={sync.me()?.id ?? null}
                isAdmin={sync.isAdmin}
                isOwner={sync.isOwner}
                onError={setError}
                onRunOp={sync.runOp}
              />

              <TeamsSection
                workspaceId={props.params.workspaceId}
                teams={data().teams}
                deactivatedTeams={data().deactivatedTeams}
                members={data().members}
                meId={sync.me()?.id ?? null}
                isWsAdmin={sync.isWsAdmin}
                myRole={data().myRole}
                onError={setError}
                onNotice={setNotice}
                onRelayTeamOp={sync.relayTeamOp}
              />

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
    </main>
  );
}
