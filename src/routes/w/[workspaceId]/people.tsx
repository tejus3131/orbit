// `/w/:ws/people`: members, invites and teams. A wiring route (L5 rule 6) —
// the engine, relay and op plumbing live in components/members/route/ (the
// store mirror included, #134 slice 3); panels render from
// components/members/.
import { Title } from '@solidjs/meta';
import type { RouteProps } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { brand } from '../../../lib/brand';
import { Page } from '../../../components/frame/Page';
import { PanelBoundary } from '../../../components/PanelBoundary';
import { createMembersSync } from '../../../components/members/route/create-members-sync';
import { MembersHeader } from '../../../components/members/MembersHeader';
import { MembersNotices } from '../../../components/members/MembersNotices';
import { InviteSection } from '../../../components/members/InviteSection';
import { MembersList } from '../../../components/members/MembersList';
import { TeamsSection } from '../../../components/members/TeamsSection';

export default function PeoplePage(props: RouteProps<'/w/:workspaceId/people'>) {
  const sync = createMembersSync(props);

  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);

  return (
    <Page width="3xl">
      <Title>People - {brand.name}</Title>
      {/* The page's one panel boundary (card #118): a roster failure stays on the page. */}
      <PanelBoundary name="members" route="members">
        <Show when={sync.detail()} fallback={<p class="mt-8 text-sm text-neutral-400">Loading…</p>}>
          {(data) => (
            <>
              <MembersHeader
                workspaceId={props.params.workspaceId}
                subtitle="People with access"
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
            </>
          )}
        </Show>
      </PanelBoundary>
    </Page>
  );
}
