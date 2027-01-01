// The invite page: /invite/<token> (journeys: Arriving C1). Signed-out
// visitors are sent to sign-in with `next` pointing back here (the server
// function throws that redirect itself); signed-in ones see who invited
// them to what, and join only when they say so.
import { Title } from '@solidjs/meta';
import { useNavigate } from '@solidjs/router';
import { revalidate } from '@solidjs/router';
import type { RouteProps } from '@solidjs/router';
import { Show, createSignal, onSettled } from 'solid-js';

import { OfflineNote } from '../../components/OfflineNote';
import { Button, buttonClass } from '../../components/ui/Button';
import { OrbitMark } from '../../components/ui/OrbitMark';
import { Surface } from '../../components/ui/Surface';
import {
  acceptInvite,
  enterWorkspaceOrdered,
  myProfileForRelay,
  previewInvite,
  type InvitePreview,
} from '../../lib/workspaces';
import { useOffline } from '../../lib/use-offline';
import { broadcastMemberJoined } from '../../lib/workspace-relay';
import { captureInviteAccepted } from '../../lib/telemetry';
import { errorMessage } from '../../lib/error-message';
import { errorCodeOf, type ErrorCode } from '../../lib/errors/catalogue';
import { isNetworkFailure } from '../../lib/errors/network';
import { brand } from '../../lib/brand';
import { workspacePath } from '../../lib/nav/addresses';

export default function AcceptInvite(props: RouteProps<'/invite/:token'>) {
  const navigate = useNavigate();
  const [error, setError] = createSignal<string | null>(null);
  const [errorCode, setErrorCode] = createSignal<ErrorCode | null>(null);
  const [invite, setInvite] = createSignal<Extract<InvitePreview, { state: 'ok' }> | null>(null);
  const [joining, setJoining] = createSignal(false);
  // The invite was not refused, we just could not reach it: worth another go.
  const [retryable, setRetryable] = createSignal(false);
  const offline = useOffline();

  /** Genuine failures only — redirects are applied by the router and the
   *  call resolves with no payload. */
  const fail = (err: unknown, canRetry = isNetworkFailure(err)) => {
    setRetryable(canRetry);
    setErrorCode(errorCodeOf(err));
    setError(errorMessage(err, 'Could not accept the invitation'));
  };

  /** Best-effort announcement of THIS member to the workspace's viewers. */
  const broadcastMemberJoinedFor = async (workspaceId: string) => {
    try {
      const member = await myProfileForRelay(workspaceId);
      if (member) await broadcastMemberJoined(workspaceId, member);
    } catch {
      // Best effort — the echo covers a missed announce.
    }
  };

  // A redirect carrier (e.g. "sign in first, with next") resolves with no
  // payload — only a real acceptance returns { workspaceId }, and only
  // that navigates.
  const join = async () => {
    setJoining(true);
    try {
      const result = (await enterWorkspaceOrdered(() => acceptInvite(props.params.token))) as
        { workspaceId?: string; daysSinceInvite?: number | null } | null | undefined | 'superseded';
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
      fail(err);
    }
  };

  const open = async () => {
    setError(null);
    setErrorCode(null);
    setJoining(false);
    try {
      const preview = (await previewInvite(props.params.token)) as InvitePreview | undefined;
      if (preview?.state === 'ok') setInvite(preview);
      // Nothing to offer: accepting can only refuse, and it says why.
      else if (preview) await join();
    } catch (err) {
      // Refusals come back as a state, so a throw here is a failed read.
      fail(err, true);
    }
  };

  onSettled(() => {
    void open();
  });

  // The refusal reasons are catalogue codes (0099): expired invites get
  // their own state; a refusal of this account (wrong address, or a
  // domain no longer allowed) says so; everything else stays the generic
  // invalid-invite card.
  const heading = () =>
    retryable()
      ? "Couldn't open the invitation"
      : errorCode() === 'PRECONDITION'
        ? 'Invite expired'
        : errorCode() === 'FORBIDDEN'
          ? "You can't accept this invite"
          : 'Invitation problem';

  return (
    <main class="mx-auto flex min-h-[80vh] w-full max-w-sm flex-col justify-center px-4 py-orb-6 text-center text-orb-text">
      <Title>Invitation - {brand.name}</Title>
      <Surface radius="lg">
        <div class="flex flex-col items-center gap-orb-3 p-orb-5">
          <Show
            when={!error()}
            fallback={
              <>
                <OrbitMark state={retryable() ? 'issue' : 'locked'} />
                <h1 class="text-orb-lg font-semibold">{heading()}</h1>
                <p role="alert" class="text-orb-md text-orb-danger">
                  {error()}
                </p>
                {/* A refused account's message already says what to do next;
                    the resend hint would point the person the wrong way. */}
                <Show when={!retryable() && errorCode() !== 'FORBIDDEN'}>
                  <p class="text-orb-md text-orb-text-2">
                    Ask an admin to resend it — links can be used only once.
                  </p>
                </Show>
                <Show when={retryable()}>
                  <Button size="lg" disabled={offline()} onClick={() => void open()}>
                    Retry
                  </Button>
                  <OfflineNote label="You’re offline. Retry once you’re connected." />
                </Show>
                <a href="/home" class={buttonClass(retryable() ? 'ghost' : 'primary', 'lg')}>
                  Go to {brand.name}
                </a>
              </>
            }
          >
            <Show
              when={invite()}
              fallback={
                <div
                  role="status"
                  class="flex flex-col items-center gap-orb-3 text-orb-md text-orb-text-2"
                >
                  <OrbitMark state="loading" />
                  {joining() ? 'Joining…' : 'Opening your invitation…'}
                </div>
              }
            >
              {(offer) => (
                <>
                  <p class="text-orb-md text-orb-text-2">
                    {offer().inviter ?? 'Someone'} invited you to
                  </p>
                  <h1 class="text-orb-xl font-semibold break-words">{offer().workspace}</h1>
                  <p class="text-orb-md text-orb-text-2">
                    You’ll join as {offer().role === 'admin' ? 'an admin' : 'a member'}, signed in
                    as <span class="break-all text-orb-text">{offer().email}</span>.
                  </p>
                  <p class="rounded-orb-sm bg-orb-bg-1 p-orb-3 text-orb-sm text-orb-text-2">
                    What you write here stays with this workspace, with your name, even if you
                    leave.
                  </p>
                  <div class="flex w-full flex-col gap-orb-2">
                    <Button
                      size="lg"
                      busy={joining()}
                      disabled={offline()}
                      onClick={() => void join()}
                    >
                      {joining() ? 'Joining…' : 'Join workspace'}
                    </Button>
                    <a href="/home" class={buttonClass('ghost', 'lg')}>
                      Not now
                    </a>
                  </div>
                  <OfflineNote label="You’re offline. Joining needs a connection." />
                </>
              )}
            </Show>
          </Show>
        </div>
      </Surface>
    </main>
  );
}
