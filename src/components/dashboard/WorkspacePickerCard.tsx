// Extracted from the dashboard route (card #137): the
// no-current-workspace state — pick one (or create) — leaving or
// deleting a workspace lands here instead of a dead dashboard.
import { For, Show, createMemo, createSignal } from 'solid-js';

import { revalidate } from '@solidjs/router';

import { getMyWorkspaces, switchWorkspaceOrdered } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { CreateWorkspaceCard } from './CreateWorkspaceCard';

export function WorkspacePickerCard() {
  const workspaces = createMemo(() => getMyWorkspaces());
  const [busy, setBusy] = createSignal<string | null>(null);
  const [pickError, setPickError] = createSignal<string | null>(null);
  const pick = async (id: string) => {
    if (busy()) return;
    setBusy(id);
    setPickError(null);
    try {
      const outcome = await switchWorkspaceOrdered(id);
      // A superseded pick means a newer selection owns the outcome —
      // don't refresh on its behalf.
      if (outcome === 'superseded') return;
      revalidate('workspaces');
      revalidate('boards');
    } catch (cause) {
      setPickError(errorMessage(cause, 'Could not open that workspace'));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section class="mt-10">
      <h2 class="text-xs font-semibold uppercase tracking-wider text-neutral-400">
        Your workspaces
      </h2>
      <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
        You're not in a workspace right now — pick one to open its boards.
      </p>
      <Show when={pickError()}>
        <p class="mt-1 text-sm text-red-500">{pickError()}</p>
      </Show>
      <ul class="mt-4 grid gap-3 sm:grid-cols-2">
        <For each={workspaces()}>
          {(workspace) => (
            <li>
              <button
                type="button"
                disabled={busy() !== null}
                class="w-full rounded-2xl border border-neutral-200 bg-white p-4 text-left transition hover:border-indigo-300 hover:shadow-sm disabled:opacity-60 dark:border-neutral-800 dark:bg-neutral-900 dark:hover:border-indigo-700"
                onClick={() => void pick(workspace.id)}
              >
                <p class="font-medium">{workspace.name}</p>
                <p class="mt-1 text-xs capitalize text-neutral-400">
                  {workspace.role}
                  {workspace.team_admin_of.length > 0
                    ? ` · admin of ${workspace.team_admin_of.length} team${workspace.team_admin_of.length === 1 ? '' : 's'}`
                    : ''}
                </p>
                <p class="mt-2 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  {busy() === workspace.id ? 'Opening…' : 'Open →'}
                </p>
              </button>
            </li>
          )}
        </For>
        <li>
          <CreateWorkspaceCard />
        </li>
      </ul>
    </section>
  );
}
