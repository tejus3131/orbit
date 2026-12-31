// The workspace's name: owners change it, everyone else reads it.
import { Show, createEffect, createSignal } from 'solid-js';

import { renameWorkspace } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { SettingsSection } from './SettingsSection';

export function WorkspaceName(props: { workspaceId: string; name: string; isOwner: boolean }) {
  const offline = useOffline();
  // null = untouched, so a teammate's rename still shows.
  const [draft, setDraft] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const value = () => draft() ?? props.name;
  const changed = () => value().trim() !== '' && value().trim() !== props.name;
  // Once the saved name arrives, the field follows the workspace again.
  createEffect(
    () => draft() === props.name,
    (saved) => {
      if (saved) setDraft(null);
    },
  );

  const rename = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!changed() || busy()) return;
    setBusy(true);
    // What is being saved, so the field can tell when it has arrived.
    setDraft(value().trim());
    try {
      await renameWorkspace(props.workspaceId, value().trim());
      showToast({ message: 'Workspace renamed' });
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not rename'), tone: 'danger' });
    }
    setBusy(false);
  };

  return (
    <SettingsSection title="Name" hint={props.isOwner ? undefined : 'Only owners can change this.'}>
      <Show when={props.isOwner} fallback={<p class="text-orb-md">{props.name}</p>}>
        <form class="flex gap-orb-2" onSubmit={rename}>
          <div class="w-72 min-w-0">
            <Input
              aria-label="Workspace name"
              maxlength={80}
              value={value()}
              disabled={offline()}
              onInput={setDraft}
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            busy={busy()}
            disabled={!changed() || offline()}
          >
            Save
          </Button>
        </form>
      </Show>
    </SettingsSection>
  );
}
