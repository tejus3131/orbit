// Extracted from the dashboard route (card #137): the zero-workspace
// state — new accounts land here (no pre-created workspace anymore) —
// a single CTA to start one.
import { Show, createSignal } from 'solid-js';

import { revalidate } from '@solidjs/router';

import { createWorkspace, enterWorkspaceOrdered } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';

export function CreateWorkspaceCard(props: { onCreated?: (workspaceId: string) => void } = {}) {
  const [name, setName] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const create = async () => {
    const submitted = name().trim();
    if (!submitted || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await enterWorkspaceOrdered(() => createWorkspace(submitted));
      if (outcome !== 'superseded') {
        revalidate('workspaces');
        revalidate('boards');
        props.onCreated?.(outcome.id);
      } else {
        // A newer intent owns the outcome and this card stays mounted —
        // become usable again instead of stranding on "Creating…".
        setBusy(false);
      }
    } catch (cause) {
      setError(errorMessage(cause, 'Could not create the workspace'));
      setBusy(false);
    }
  };

  return (
    <section class="mt-10 rounded-2xl border border-dashed border-neutral-300 bg-white p-8 text-center dark:border-neutral-700 dark:bg-neutral-900">
      <p class="text-3xl">🗂️</p>
      <h2 class="mt-3 text-lg font-semibold tracking-tight">Create your workspace</h2>
      <p class="mx-auto mt-1 max-w-md text-sm text-neutral-500 dark:text-neutral-400">
        A workspace holds your boards, teammates, and teams. If you were invited to one, accept the
        invite from your email instead — you'll join exactly that.
      </p>
      <form
        class="mx-auto mt-5 flex max-w-sm gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <input
          class="flex-1"
          placeholder="e.g. Acme"
          value={name()}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <button
          type="submit"
          disabled={!name().trim() || busy()}
          class="shrink-0 rounded-lg bg-indigo-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {busy() ? 'Creating…' : 'Create workspace'}
        </button>
      </form>
      <Show when={error()}>
        <p class="mt-2 text-sm text-red-500">{error()}</p>
      </Show>
    </section>
  );
}
