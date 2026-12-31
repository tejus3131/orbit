// The team page header: name, description, and (for those who may) one Edit
// dialog and a menu holding deactivate, which says what access goes first.
import { Show, createSignal } from 'solid-js';

import { EntityHeader } from '../members/EntityHeader';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Field, Input, Textarea } from '../ui/Input';
import { Menu } from '../ui/Popover';
import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';

export function TeamHeader(props: {
  /** The team's name, or a deactivated team's. */
  name: string | undefined;
  description: string | undefined;
  /** Edit needs manage rights on a live team. */
  canEdit: boolean;
  canDeactivate: boolean;
  /** Boards the team gives access to, named before deactivating. */
  boardNames: string[];
  /** Rejects when the save is refused. */
  onSave: (changes: { name?: string; description?: string }) => Promise<void>;
  onDeactivate: () => void;
}) {
  const offline = useOffline();
  const [editing, setEditing] = createSignal(false);
  const [retiring, setRetiring] = createSignal(false);
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');

  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  // What the fields showed at open: only a field changed here is saved, so an
  // untouched one can't overwrite a teammate's edit.
  let opened = { name: '', description: '' };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    const next = name().trim();
    const about = description().trim();
    const changes = {
      ...(next && next !== opened.name ? { name: next } : {}),
      ...(about !== opened.description ? { description: about } : {}),
    };
    if (Object.keys(changes).length === 0) return setEditing(false);
    setBusy(true);
    setError(null);
    try {
      await props.onSave(changes);
      setEditing(false);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not save the team');
      // Dismissed while saving: say it where it can still be seen.
      if (editing()) setError(message);
      else showToast({ message, tone: 'danger' });
    }
    setBusy(false);
  };

  return (
    // L5 rule 7 (card #118): a render failure here collapses only the header.
    <PanelBoundary name="team" route="team">
      <EntityHeader
        picture={
          <span class="flex size-12 shrink-0 items-center justify-center rounded-orb-md bg-orb-bg-2 text-orb-text-2">
            <Icon name="users" size={20} />
          </span>
        }
        title={`@${props.name ?? ''}`}
        actions={
          <>
            <Show when={props.canEdit}>
              <Button
                variant="secondary"
                disabled={offline()}
                onClick={() => {
                  opened = { name: props.name ?? '', description: props.description ?? '' };
                  setName(opened.name);
                  setDescription(opened.description);
                  setError(null);
                  setEditing(true);
                }}
              >
                Edit team
              </Button>
            </Show>
            <Show when={props.canDeactivate}>
              <Menu
                variant="ghost"
                label="Team actions"
                button={<Icon name="dots-three" />}
                items={[
                  {
                    label: 'Deactivate team…',
                    icon: 'trash',
                    danger: true,
                    disabled: offline(),
                    onSelect: () => setRetiring(true),
                  },
                ]}
              />
            </Show>
          </>
        }
      >
        <Show when={props.description}>
          <p>{props.description}</p>
        </Show>
        <OfflineNote />
      </EntityHeader>

      <Dialog open={editing()} title="Edit team" onClose={() => setEditing(false)}>
        <form class="flex flex-col gap-orb-3" onSubmit={save}>
          <Field label="Name">
            <Input maxlength="60" required value={name()} onInput={setName} />
          </Field>
          <Field label="Description (optional)">
            <Textarea rows={2} maxlength="500" value={description()} onInput={setDescription} />
          </Field>
          <Show when={error()}>
            <p role="alert" class="text-orb-sm text-orb-danger">
              {error()}
            </p>
          </Show>
          <div class="flex justify-end">
            <Button type="submit" busy={busy()} disabled={offline()}>
              Save
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={retiring()}
        title={`Deactivate @${props.name ?? ''}?`}
        onClose={() => setRetiring(false)}
        actions={
          <>
            <Button variant="ghost" onClick={() => setRetiring(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={offline()}
              onClick={() => {
                setRetiring(false);
                props.onDeactivate();
              }}
            >
              Deactivate
            </Button>
          </>
        }
      >
        <p>
          {props.boardNames.length === 0
            ? 'It gives access to no boards. Its members leave the team.'
            : `Its members lose the access it gives to: ${props.boardNames.join(', ')}.`}
        </p>
        <p class="mt-orb-2 text-orb-text-2">You can reinstate it later.</p>
      </Dialog>
    </PanelBoundary>
  );
}
