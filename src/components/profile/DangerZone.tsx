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
      navigate('/sign-in?deletion=scheduled');
    } catch (err) {
      setDeleteError(errorMessage(err, 'Could not schedule the deletion'));
      setDeleting(false);
    }
  };

  return (
    <section class="rounded-2xl border border-red-200 bg-white p-5 dark:border-red-900 dark:bg-neutral-900">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-red-500 dark:text-red-400">
        Danger zone
      </h2>
      <div class="mt-4 flex flex-col gap-3">
        <div>
          <p class="text-sm font-medium">Delete your account</p>
          <p class="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
            Your account is deleted 30 days after you ask, and signing in during that time cancels
            it. You are signed out everywhere now. Workspaces where you are the only member are
            removed. What you added to shared workspaces stays there under your name and photo.
            Workspaces you own with other people must be transferred first.
          </p>
        </div>
        <Show
          when={confirmDelete() === 'idle'}
          fallback={
            <div class="flex flex-col gap-2">
              <p class="text-sm text-red-600 dark:text-red-400">
                Type <span class="font-mono font-semibold">delete</span> to confirm. You are signed
                out now and the account is deleted in 30 days.
              </p>
              <form
                class="flex max-w-sm items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void deleteAccountNow();
                }}
              >
                <input
                  class="w-36 font-mono text-sm"
                  placeholder="delete"
                  aria-label="Type delete to confirm"
                  disabled={offline()}
                  onInput={(e) => setDeleteWord(e.currentTarget.value)}
                />
                <button
                  type="submit"
                  disabled={deleting() || deleteWord() !== 'delete' || offline()}
                  class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-60"
                >
                  {deleting() ? 'Scheduling…' : 'Schedule deletion'}
                </button>
                <button
                  type="button"
                  class="rounded-lg px-3 py-2 text-sm font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  onClick={() => setConfirmDelete('idle')}
                >
                  Cancel
                </button>
              </form>
              <Show when={deleteError()}>
                <p role="alert" class="text-sm text-red-600 dark:text-red-400">
                  {deleteError()}
                </p>
              </Show>
            </div>
          }
        >
          <button
            type="button"
            disabled={offline()}
            class="w-fit rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
            onClick={() => setConfirmDelete('confirm')}
          >
            Delete account…
          </button>
          <OfflineNote />
        </Show>
      </div>
    </section>
  );
}
