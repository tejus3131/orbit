// Extracted from the dashboard route (card #137): the zero-workspace
// state — new accounts land here (no pre-created workspace anymore) —
// a single CTA to start one.
import { Show, createSignal } from 'solid-js';

import { revalidate } from '@solidjs/router';

import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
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
    <section class="mt-orb-5 flex flex-col items-center gap-orb-2 rounded-orb-lg border border-orb-line bg-orb-surface p-orb-5 text-center text-orb-text">
      <h2 class="text-orb-lg font-semibold">Create your workspace</h2>
      <p class="max-w-md text-orb-md text-orb-text-2">
        A workspace holds your boards, teammates, and teams. Expecting an invite? Open it from your
        email instead, and you'll join exactly that.
      </p>
      <form
        class="mt-orb-2 flex w-full max-w-sm flex-col gap-orb-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Input
          aria-label="Workspace name"
          maxlength="80"
          placeholder="e.g. Acme"
          value={name()}
          onInput={setName}
        />
        <Button type="submit" disabled={!name().trim() || busy()}>
          {busy() ? 'Creating…' : 'Create workspace'}
        </Button>
      </form>
      <Show when={error()}>
        <p role="alert" class="text-orb-md text-orb-danger">
          {error()}
        </p>
      </Show>
    </section>
  );
}
