// Grant/Deny — an admin's inline answer to an access request, wherever the
// request shows up (updates strip, notifications page). The server side
// dismisses the request from every admin's list and notifies the asker.
import { Show, createSignal } from 'solid-js';

import { revalidate } from '@solidjs/router';

import { acceptInvite } from '../lib/workspaces';
import { resolveAccessRequest } from '../lib/access';
import type { NotificationRow } from '../lib/notifications';
import { inviteTokenOf } from '../lib/invite-link';
import { errorMessage } from '../lib/error-message';
import { Button } from './ui/Button';
import { refusedOffline } from './OfflineToast';

// The token parser lives in lib (the inbox snapshot reads invite
// statuses server-side, card #140); re-exported here so the bell keeps
// its one import site.
export { inviteTokenOf };

/** Accept/Deny on an invite notification. Accept joins the workspace
 *  directly from the panel (the row's href page stays for email links);
 *  Deny just declines this notification — the invite itself is untouched.
 *  Either answer LOCKS the row: the state badge replaces the buttons. */
export function InviteActions(props: {
  row: NotificationRow;
  done: 'accepted' | 'declined' | null;
  onDone: (state: 'accepted' | 'declined') => void;
}) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // The invite row itself is the source of truth (#140): an accept away
  // from this device — the email's accept link, another tab — flips
  // workspace_invites, the live inbox re-reads it, and the row arrives
  // here with invite_status set; the done prop only knows THIS device's
  // answers. The server's accepted beats any local state.
  const done = (): 'accepted' | 'declined' | null =>
    props.row.invite_status === 'accepted' ? 'accepted' : props.done;

  const accept = async () => {
    const token = inviteTokenOf(props.row);
    if (!token || busy() || refusedOffline()) return;
    setBusy(true);
    setError(null);
    try {
      await acceptInvite(token);
      // The joined workspace is now this device's current one — refresh
      // what the dashboard and switcher know.
      revalidate('workspaces');
      revalidate('boards');
      props.onDone('accepted');
    } catch (cause) {
      // Real failures only (redirect carriers resolve empty). The reason
      // shows inline — "invalid, revoked, or already used" usually means
      // the workspace was deleted or the invite was consumed elsewhere.
      setError(errorMessage(cause, 'Could not accept'));
    } finally {
      setBusy(false);
    }
  };

  const decline = () => {
    if (busy() || refusedOffline()) return;
    props.onDone('declined');
  };

  return (
    <Show
      when={!done()}
      fallback={
        <span
          class={[
            'shrink-0 rounded-orb-xs bg-orb-bg-2 px-2 py-1 text-orb-sm font-medium',
            done() === 'accepted' ? 'orb-done text-orb-success' : 'text-orb-text-3',
          ]}
        >
          {done() === 'accepted' ? 'Accepted' : 'Declined'}
        </span>
      }
    >
      <span class="flex flex-wrap items-center gap-orb-2">
        <Button size="sm" busy={busy()} onClick={() => void accept()}>
          Accept
        </Button>
        <Button variant="secondary" size="sm" disabled={busy()} onClick={decline}>
          Deny
        </Button>
        <Show when={error()}>
          <span role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </span>
        </Show>
      </span>
    </Show>
  );
}

export function AccessRequestActions(props: { row: NotificationRow }) {
  const [busy, setBusy] = createSignal<'grant' | 'deny' | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const act = async (grant: boolean) => {
    if (busy() || refusedOffline()) return;
    setBusy(grant ? 'grant' : 'deny');
    setError(null);
    try {
      await resolveAccessRequest({
        boardId: props.row.board_id ?? '',
        ...(props.row.subject_team_id
          ? { teamId: props.row.subject_team_id }
          : { userId: props.row.subject_id ?? '' }),
        grant,
      });
      // The live inbox drops the row when the server deletes it.
    } catch (cause) {
      setError(errorMessage(cause, 'Something went wrong'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <span class="flex flex-wrap items-center gap-orb-2">
      <Button
        size="sm"
        busy={busy() === 'grant'}
        disabled={busy() !== null}
        onClick={() => void act(true)}
      >
        Grant
      </Button>
      <Button
        variant="secondary"
        size="sm"
        busy={busy() === 'deny'}
        disabled={busy() !== null}
        onClick={() => void act(false)}
      >
        Deny
      </Button>
      <Show when={error()}>
        <span role="alert" class="text-orb-sm text-orb-danger">
          {error()}
        </span>
      </Show>
    </span>
  );
}
