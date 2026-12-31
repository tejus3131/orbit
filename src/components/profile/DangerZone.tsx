// Extracted from the profile route (card #137): the danger zone — the
// typed two-step account delete. Owns the confirm flow and the delete
// op (the purge-before-landing rule included); the account read stays
// the `me` selector. Account-level ops (#255): offline it says why,
// disabled.
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createMemo, createSignal } from 'solid-js';

import { deleteAccount, getMe } from '../../lib/auth';
import { errorMessage } from '../../lib/error-message';
import { outboxPurgeUser } from '../../lib/outbox-store';
import { armSignOut } from '../../lib/session-events';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { CONTROL } from '../ui/styles';
import { Section } from './Section';

export function DangerZone() {
  const me = createMemo(() => getMe());
  const navigate = useNavigate();
  const offline = useOffline();
  const [confirmDelete, setConfirmDelete] = createSignal<'idle' | 'confirm'>('idle');
  const [deleteWord, setDeleteWord] = createSignal('');
  const [deleting, setDeleting] = createSignal(false);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);

  const deleteAccountNow = async () => {
    setDeleting(true);
    setDeleteError(null);
    const userId = me()?.id;
    try {
      await deleteAccount();
      if (userId) {
        outboxPurgeUser(userId);
        // #114: armed only on success — a refused delete (an owned
        // workspace not yet transferred, say) leaves no arm behind, so
        // no later, unrelated end of this user's session can speak this
        // tab's explicit truth by mistake. Unlike the menu's form POST
        // there is a success boundary to arm at, and the arm is
        // consumed by the flip revalidate('me') causes below (App's
        // user-id effect broadcasts it).
        armSignOut(userId);
      }
      // The server ended every session; make sure no cached view of the
      // account lingers, then land signed-out with the date to act by.
      revalidate('me');
      navigate('/auth?deletion=scheduled');
    } catch (err) {
      setDeleteError(errorMessage(err, 'Could not schedule the deletion'));
      setDeleting(false);
    }
  };

  return (
    <Section title="Delete your account">
      <p class="text-orb-text-2">
        Your account is deleted 30 days after you ask, and signing in during that time cancels it.
        You are signed out everywhere now. Workspaces where you are the only member are removed.
        What you added to shared workspaces stays there under your name and photo. Workspaces you
        own with other people must be transferred first.
      </p>
      <div class="mt-orb-3 flex flex-col items-start gap-orb-2">
        <Show
          when={confirmDelete() === 'idle'}
          fallback={
            <>
              <p>
                Type <span class="font-orb-mono font-semibold">delete</span> to confirm. You are
                signed out now and the account is deleted in 30 days.
              </p>
              <form
                class="flex flex-wrap items-center gap-orb-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void deleteAccountNow();
                }}
              >
                <input
                  data-orb=""
                  class={[CONTROL, 'h-(--orb-control-md) w-36 border-orb-line-2 font-orb-mono']}
                  placeholder="delete"
                  aria-label="Type delete to confirm"
                  disabled={offline()}
                  onInput={(e) => setDeleteWord(e.currentTarget.value)}
                />
                <Button
                  type="submit"
                  variant="danger"
                  busy={deleting()}
                  disabled={deleteWord() !== 'delete' || offline()}
                >
                  {deleting() ? 'Scheduling…' : 'Schedule deletion'}
                </Button>
                <Button variant="ghost" onClick={() => setConfirmDelete('idle')}>
                  Cancel
                </Button>
              </form>
              <Show when={deleteError()}>
                <p role="alert" class="text-orb-danger">
                  {deleteError()}
                </p>
              </Show>
            </>
          }
        >
          <Button
            variant="secondary"
            disabled={offline()}
            onClick={() => setConfirmDelete('confirm')}
          >
            Delete account…
          </Button>
          <OfflineNote />
        </Show>
      </div>
    </Section>
  );
}
