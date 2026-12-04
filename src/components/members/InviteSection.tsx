// Extracted from the members route (card #137): the invite surface — the
// invite-by-email form (with the copyable-link fallback when no mail
// provider is configured) and the pending-invites list. A panel is its
// own module so the route stays a wiring file (L5 rule 6).
import { For, Show, createSignal } from 'solid-js';

import { inviteMember, revokeInvite, type Invite, type InviteRole } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { captureTeammateInvited } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import type { WorkspaceOpPayload } from '../../lib/workspace-ops';

export function InviteSection(props: {
  workspaceId: string;
  isAdmin: () => boolean;
  invites: Invite[];
  onError: (message: string | null) => void;
  onNotice: (message: string | null) => void;
  /** Enqueue an invite op through the page's engine + relay (revoke). */
  onRunOp: (payload: WorkspaceOpPayload, send: () => Promise<unknown>) => void;
  /** Apply + relay a fresh (server-minted) invite. */
  onRelayInvite: (
    result: { id: string; token: string; createdAt: string; expiresAt: string },
    email: string,
    role: InviteRole,
  ) => void;
}) {
  // ── invite form ───────────────────────────────────────────────────────
  // Invites are server-minted (the id + token only exist post-response),
  // so offline there is nothing to queue: the form says why, disabled.
  const offline = useOffline();
  const [inviteEmail, setInviteEmail] = createSignal('');
  const [inviteRole, setInviteRole] = createSignal<InviteRole>('member');
  const [inviteBusy, setInviteBusy] = createSignal(false);
  const [inviteLink, setInviteLink] = createSignal<string | null>(null);

  const invite = async (event: SubmitEvent) => {
    event.preventDefault();
    setInviteBusy(true);
    props.onError(null);
    props.onNotice(null);
    setInviteLink(null);
    try {
      const email = inviteEmail();
      const role = inviteRole();
      const result = await inviteMember({
        workspaceId: props.workspaceId,
        email,
        role,
      });
      setInviteEmail('');
      // The invite is server-confirmed here (the aha-candidate event):
      // teammate_invited, with the channel that actually delivered it.
      captureTeammateInvited({ channel: result.emailed ? 'email' : 'link' });
      // Relay-after-ack: the server minted the invite's id + token, so
      // the payload can only exist post-response. Everyone (self
      // included) applies it as a provisional the echo retires.
      props.onRelayInvite(result, email, role);
      if (result.emailed) {
        props.onNotice(`Invitation emailed to ${email} ✓`);
      } else {
        // No mail provider configured — surface the link to copy.
        setInviteLink(result.acceptUrl);
      }
    } catch (err) {
      props.onError(errorMessage(err, 'Could not send the invitation'));
    } finally {
      setInviteBusy(false);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      props.onNotice('Link copied ✓');
    } catch {
      props.onError('Could not copy — select the link text instead.');
    }
  };

  const reinvite = async (email: string, role: InviteRole) => {
    setInviteBusy(true);
    props.onError(null);
    try {
      const result = await inviteMember({
        workspaceId: props.workspaceId,
        email,
        role,
      });
      props.onRelayInvite(result, email, role);
      if (!result.emailed) setInviteLink(result.acceptUrl);
      else props.onNotice(`Invitation emailed again to ${email} ✓`);
    } catch (err) {
      props.onError(errorMessage(err, 'Could not resend'));
    } finally {
      setInviteBusy(false);
    }
  };

  const revoke = (inviteId: string) => {
    props.onError(null);
    props.onRunOp({ kind: 'invite-revoked', inviteId }, async () => {
      await revokeInvite(inviteId);
      props.onNotice('Invitation revoked');
    });
  };

  return (
    <Show when={props.isAdmin()}>
      <section class="mt-8 rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">
          Invite someone <OfflineNote />
        </h2>
        <form class="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={invite}>
          <input
            type="email"
            required
            disabled={offline()}
            placeholder="teammate@company.com"
            value={inviteEmail()}
            onInput={(e) => setInviteEmail(e.currentTarget.value)}
            class="flex-1"
          />
          <select
            value={inviteRole()}
            disabled={offline()}
            onChange={(e) => setInviteRole(e.currentTarget.value as InviteRole)}
            class="sm:w-36"
            aria-label="Invite role"
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
          <button
            type="submit"
            disabled={inviteBusy() || offline()}
            class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {inviteBusy() ? 'Inviting…' : 'Invite'}
          </button>
        </form>
        <Show when={inviteLink()}>
          {(url) => (
            <div class="mt-3 flex flex-col gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950">
              <p class="text-amber-800 dark:text-amber-200">
                Email isn't configured yet — share this link (it also works if they don't have an
                account yet):
              </p>
              <div class="flex items-center gap-2">
                <input readonly={true} value={url()} class="flex-1 text-xs" />
                <button
                  type="button"
                  class="shrink-0 rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-200 dark:bg-amber-900 dark:text-amber-200"
                  onClick={() => void copyLink(url())}
                >
                  Copy
                </button>
              </div>
            </div>
          )}
        </Show>
      </section>

      {/* ── pending invites ─────────────────────────────────── */}
      <Show when={props.invites.length > 0}>
        <section class="mt-6">
          <h2 class="mb-3 text-sm font-semibold uppercase tracking-wider text-neutral-400">
            Pending invitations <OfflineNote />
          </h2>
          <ul class="divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            <For each={props.invites}>
              {(invite) => (
                <li class="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                  <span class="min-w-0 flex-1 truncate">{invite.email}</span>
                  <span class="capitalize text-neutral-400">{invite.role}</span>
                  {/* The window (0099): a pending invite past its
                    seven days can't be accepted — say so, next
                    to the button that re-arms it. */}
                  <Show when={new Date(invite.expires_at).getTime() < Date.now()}>
                    <span class="text-xs font-medium text-amber-600 dark:text-amber-400">
                      Expired
                    </span>
                  </Show>
                  <button
                    type="button"
                    class="rounded-lg px-2 py-1 text-xs font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    onClick={() => void copyLink(`${location.origin}/invite/${invite.token}`)}
                  >
                    Copy link
                  </button>
                  <button
                    type="button"
                    disabled={offline() || inviteBusy()}
                    class="rounded-lg px-2 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 disabled:opacity-50 dark:text-indigo-400 dark:hover:bg-indigo-950"
                    onClick={() => void reinvite(invite.email, invite.role)}
                  >
                    Reinvite
                  </button>
                  <button
                    type="button"
                    disabled={offline()}
                    class="rounded-lg px-2 py-1 text-xs font-medium text-red-500 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-red-950"
                    onClick={() => void revoke(invite.id)}
                  >
                    Revoke
                  </button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Show>
    </Show>
  );
}
