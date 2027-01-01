// Extracted from the dashboard route (card #137): the zero-workspace
// state — new accounts land here (no pre-created workspace anymore) —
// a single CTA to start one.
import { Show, createSignal } from 'solid-js';

import { revalidate } from '@solidjs/router';

import { createWorkspace, enterWorkspaceOrdered } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

export function CreateWorkspaceCard(
  props: {
    onCreated?: (workspaceId: string) => void;
    /** In a dialog, which has the title and the frame. */
    plain?: boolean;
  } = {},
) {
  const offline = useOffline();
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
    <section
      class={
        props.plain
          ? ''
          : 'mt-8 rounded-orb-lg border border-orb-line bg-orb-surface p-orb-6 text-center'
      }
    >
      <Show when={!props.plain}>
        <h2 class="text-orb-lg font-semibold text-orb-text">Create your workspace</h2>
      </Show>
      <p class="mx-auto mt-orb-1 max-w-md text-orb-md text-orb-text-2">
        A workspace holds your boards, teammates, and teams. If you were invited to one, accept the
        invite from your email instead — you'll join exactly that.
      </p>
      <form
        class="mx-auto mt-orb-4 flex max-w-sm gap-orb-2"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Input
          aria-label="Workspace name"
          placeholder="e.g. Acme"
          value={name()}
          onInput={setName}
        />
        <Button type="submit" busy={busy()} disabled={!name().trim() || offline()}>
          {busy() ? 'Creating…' : 'Create workspace'}
        </Button>
      </form>
      <OfflineNote label="Creating a workspace needs a connection" />
      <Show when={error()}>
        <p class="mt-orb-2 text-orb-md text-orb-danger" role="alert">
          {error()}
        </p>
      </Show>
    </section>
  );
}
