// Invites not yet accepted: when they were sent, when they lapse (seven
// days, 0099), and copy / resend / revoke. Admins only — RLS hides the rows.
import { For, Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { EmptyState } from '../ui/States';
import { Surface } from '../ui/Surface';
import { askFirst } from '../../lib/confirm';
import { inviteMember, revokeInvite, type Invite } from '../../lib/workspaces';
import { copyLink } from '../../lib/copy-link';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { showToast } from '../../lib/toasts';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';
import type { RelayInvite } from './InviteDialog';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function lapses(expiresAt: string, now = Date.now()): string {
  const left = Math.ceil((new Date(expiresAt).getTime() - now) / 86_400_000);
  if (left <= 0) return 'Expired';
  return left === 1 ? 'expires tomorrow' : `expires in ${left} days`;
}

export function PendingInvites(props: {
  workspaceId: string;
  invites: Invite[];
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
  onRelayInvite: RelayInvite;
}) {
  const offline = useOffline();
  const [busy, setBusy] = createSignal<string | null>(null);
  const linkFor = (token: string) => `${location.origin}/invite/${token}`;

  const resend = async (invite: Invite) => {
    setBusy(invite.id);
    try {
      const result = await inviteMember({
        workspaceId: props.workspaceId,
        email: invite.email,
        role: invite.role,
      });
      props.onRelayInvite(result, invite.email, invite.role);
      showToast(
        result.emailed
          ? { message: `Invite emailed again to ${invite.email}` }
          : {
              message: "Invite renewed. Email isn't set up.",
              tone: 'plain',
              action: { label: 'Copy link', run: () => void copyLink(result.acceptUrl) },
            },
      );
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not resend'), tone: 'danger' });
    } finally {
      setBusy(null);
    }
  };

  const revoke = (invite: Invite) =>
    props.onRunOp({ kind: 'invite-revoked', inviteId: invite.id }, async () => {
      await revokeInvite(invite.id);
      showToast({ message: `Invite to ${invite.email} revoked` });
    });

  return (
    <Show
      when={props.invites.length > 0}
      fallback={
        <EmptyState
          icon="paper-plane-tilt"
          title="No pending invites"
          body="People you invite show here until they join."
        />
      }
    >
      <Surface>
        <ul class="divide-y divide-orb-line">
          <For each={props.invites}>
            {(invite) => (
              <li class="flex flex-wrap items-center gap-orb-2 px-orb-4 py-orb-3">
                <div class="min-w-0 flex-1 basis-52">
                  <p class="truncate text-orb-md font-medium">{invite.email}</p>
                  <p class="text-orb-sm text-orb-text-2">
                    <span class="capitalize">{invite.role}</span> · sent {day(invite.created_at)} ·{' '}
                    <span class={{ 'text-orb-warning': lapses(invite.expires_at) === 'Expired' }}>
                      {lapses(invite.expires_at)}
                    </span>
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyLink(linkFor(invite.token))}
                >
                  Copy link
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  busy={busy() === invite.id}
                  disabled={offline() || busy() !== null}
                  onClick={() => void resend(invite)}
                >
                  Resend
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={offline()}
                  onClick={() =>
                    askFirst({
                      title: `Revoke the invite to ${invite.email}?`,
                      body: 'The link they got stops working.',
                      note: 'You can invite them again.',
                      action: 'Revoke invite',
                      run: () => revoke(invite),
                    })
                  }
                >
                  Revoke…
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Surface>
    </Show>
  );
}
