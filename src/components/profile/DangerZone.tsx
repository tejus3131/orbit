// Extracted from the profile route (card #137): the danger zone — the
// typed two-step account delete. Owns the confirm flow and the
// deletion request (0145: the 30-day grace — nothing is removed at
// request time, signing in again cancels); the account read stays the
// `me` selector. Account-level ops (#255): offline it says why,
// disabled.
import { Show, createMemo, createSignal } from 'solid-js';

import { deleteAccount, getMe } from '../../lib/auth';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';

export function DangerZone() {
  const me = createMemo(() => getMe());
  const offline = useOffline();
  const [confirmDelete, setConfirmDelete] = createSignal<'idle' | 'confirm'>('idle');
  const [deleteWord, setDeleteWord] = createSignal('');
  const [deleting, setDeleting] = createSignal(false);
  const [scheduled, setScheduled] = createSignal(false);
  const [deleteError, setDeleteError] = createSignal<string | null>(null);

  const requestDeletion = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteAccount();
      // Nothing is deleted here (0145): a 30-day grace follows, and
      // signing in during it cancels the request. The session stays
      // valid; the page just says where things stand.
      setScheduled(true);
      setDeleting(false);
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
        <Show
          when={!scheduled()}
          fallback={
            <p role="status" class="text-sm text-red-600 dark:text-red-400">
              Your account is scheduled for deletion on{' '}
              {new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toLocaleDateString()}. Signing in
              again before then cancels it — everything stays as it is until the 30 days are up.
            </p>
          }
        >
          <div>
            <p class="text-sm font-medium">Delete your account</p>
            <p class="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
              Schedules the account for deletion in 30 days. Boards you own and any workspace you're
              the only member of are removed with it; workspaces you own with other people must be
              transferred first. Signing in again during the 30 days cancels the deletion.
            </p>
          </div>
          <Show
            when={confirmDelete() === 'idle'}
            fallback={
              <div class="flex flex-col gap-2">
                <p class="text-sm text-red-600 dark:text-red-400">
                  Type <span class="font-mono font-semibold">delete</span> to confirm — the deletion
                  is scheduled for 30 days out.
                </p>
                <form
                  class="flex max-w-sm items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void requestDeletion();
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
        </Show>
      </div>
    </section>
  );
}
