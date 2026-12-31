// Deleting the workspace (X4), the one irreversible act here: owners only,
// confirmed by typing its name.
import { revalidate, useNavigate } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { deleteWorkspace } from '../../lib/workspaces';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { SettingsSection } from './SettingsSection';

export function DangerZone(props: { workspaceId: string; workspaceName: string }) {
  const navigate = useNavigate();
  const offline = useOffline();
  const [asking, setAsking] = createSignal(false);
  const [typed, setTyped] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const confirmed = () => typed().trim() === props.workspaceName;

  const remove = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!confirmed() || busy()) return;
    setBusy(true);
    setError(null);
    try {
      await deleteWorkspace(props.workspaceId);
      revalidate('workspaces');
      revalidate('boards');
      navigate('/home');
    } catch (cause) {
      // The refusal names what still holds content.
      setError(errorMessage(cause, 'Could not delete the workspace'));
      setBusy(false);
    }
  };

  return (
    <SettingsSection
      title="Delete workspace"
      hint="Removes every board, card, comment, team and invite, for everyone."
    >
      <Button
        variant="danger"
        disabled={offline()}
        onClick={() => {
          setTyped('');
          setError(null);
          setAsking(true);
        }}
      >
        Delete this workspace…
      </Button>
      <Show when={asking()}>
        <Dialog open title={`Delete ${props.workspaceName}?`} onClose={() => setAsking(false)}>
          <form class="flex flex-col gap-orb-3" onSubmit={remove}>
            <p>
              This can't be undone. It is refused while any board still holds cards or chat: retire
              those boards first.
            </p>
            <Field label={`Type “${props.workspaceName}” to confirm`}>
              <Input value={typed()} autocomplete="off" onInput={setTyped} />
            </Field>
            <Show when={error()}>
              <p role="alert" class="text-orb-sm text-orb-danger">
                {error()}
              </p>
            </Show>
            <div class="flex justify-end">
              <Button
                type="submit"
                variant="danger"
                busy={busy()}
                disabled={!confirmed() || offline()}
              >
                {busy() ? 'Deleting…' : 'Delete workspace'}
              </Button>
            </div>
          </form>
        </Dialog>
      </Show>
    </SettingsSection>
  );
}
