// The invite acceptance page: /invite/<token>. Signed-out visitors are
// sent to sign-in with `next` pointing back here (the server function
// throws that redirect itself); signed-in ones join the workspace and land
// on the dashboard — already switched to it.
import { Title } from '@solidjs/meta';
import { useNavigate } from '@solidjs/router';
import { revalidate } from '@solidjs/router';
import type { RouteProps } from '@solidjs/router';
import { Show, createSignal, onSettled } from 'solid-js';

import { acceptInvite, enterWorkspaceOrdered, myProfileForRelay } from '../../lib/workspaces';
import { broadcastMemberJoined } from '../../lib/workspace-relay';
import { captureInviteAccepted } from '../../lib/telemetry';
import { errorMessage } from '../../lib/error-message';
import { errorCodeOf, type ErrorCode } from '../../lib/errors/catalogue';
import { brand } from '../../lib/brand';
import { workspacePath } from '../../lib/nav/addresses';

export default function AcceptInvite(props: RouteProps<'/invite/:token'>) {
  const navigate = useNavigate();
  const [error, setError] = createSignal<string | null>(null);
  const [errorCode, setErrorCode] = createSignal<ErrorCode | null>(null);

  /** Best-effort announcement of THIS member to the workspace's viewers. */
  const broadcastMemberJoinedFor = async (workspaceId: string) => {
    try {
      const member = await myProfileForRelay(workspaceId);
      if (member) await broadcastMemberJoined(workspaceId, member);
    } catch {
      // Best effort — the echo covers a missed announce.
    }
  };

  onSettled(() => {
    void (async () => {
      try {
        // A redirect carrier (e.g. "sign in first, with next") is applied
        // by the router and the call RESOLVES with no payload — only a
        // real acceptance returns { workspaceId }, and only that navigates.
        const result = (await enterWorkspaceOrdered(() => acceptInvite(props.params.token))) as
          | { workspaceId?: string; daysSinceInvite?: number | null }
          | null
          | undefined
          | 'superseded';
        if (result === 'superseded') {
          // A newer workspace choice owns the outcome (the global switcher
          // is mounted on this page too). Leave quietly instead of
          // stranding the page in "Joining…" with no terminal state —
          // navigating home writes nothing, so the newer choice stands.
          navigate('/home');
          return;
        }
        if (result?.workspaceId) {
          // The invite_accepted behavior event: the join is the action;
          // the invite's age came back with it (null when unreadable).
          captureInviteAccepted({ daysSinceInvite: result.daysSinceInvite ?? null });
          // Joined + this device's workspace cookie switched. Refresh the
          // workspace list (the "current" flag reads the cookie) and land
          // in the workspace.
          revalidate('workspaces');
          // Tell everyone already viewing the workspace: the member list
          // gains this row NOW (provisional until the echo retires it).
          void broadcastMemberJoinedFor(result.workspaceId);
          navigate(workspacePath(result.workspaceId));
        }
      } catch (err) {
        // Genuine failures only — redirects resolved above.
        setErrorCode(errorCodeOf(err));
        setError(errorMessage(err, 'Could not accept the invitation'));
      }
    })();
  });

  // The refusal reasons are catalogue codes (0099): expired invites get
  // their own state; a refusal of this account (wrong address, or a
  // domain no longer allowed) says so; everything else stays the generic
  // invalid-invite card.
  const heading = () =>
    errorCode() === 'PRECONDITION'
      ? 'Invite expired'
      : errorCode() === 'FORBIDDEN'
        ? "You can't accept this invite"
        : 'Invitation problem';

  return (
    <main class="mx-auto flex min-h-[80vh] max-w-sm flex-col justify-center px-4">
      <Title>Invitation - {brand.name}</Title>
      <div class="rounded-2xl border border-neutral-200 bg-white p-6 text-center shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        <Show
          when={!error()}
          fallback={
            <>
              <p class="text-lg font-semibold">{heading()}</p>
              <p role="alert" class="mt-2 text-sm text-red-600 dark:text-red-400">
                {error()}
              </p>
              {/* A refused account's message already says what to do next;
                  the resend hint would point the person the wrong way. */}
              <Show when={errorCode() !== 'FORBIDDEN'}>
                <p class="mt-3 text-sm text-neutral-500 dark:text-neutral-400">
                  Ask an admin to resend it — links can be used only once.
                </p>
              </Show>
              <a
                href="/home"
                class="mt-5 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                Go to {brand.name}
              </a>
            </>
          }
        >
          <p class="text-lg font-semibold">Joining…</p>
          <p class="mt-2 animate-pulse text-sm text-neutral-400">Accepting your invitation</p>
        </Show>
      </div>
    </main>
  );
}
