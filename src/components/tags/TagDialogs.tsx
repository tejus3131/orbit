// The tag page's two dialogs, edit and merge. Their own chunk: they load on
// first use, so reading a tag doesn't pay for them.
import { Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input, Textarea } from '../ui/Input';
import { Select } from '../ui/Select';
import type { TagEntity } from '../../lib/entity-store';
import type { createTagEdit } from './tag-edit';

/** Mounted each time one opens, so the drafts start from the tag as it is. */
export default function TagDialogs(props: {
  tag: TagEntity | null;
  others: { id: string; name: string }[];
  offline: boolean;
  edit: ReturnType<typeof createTagEdit>;
  editing: boolean;
  merging: boolean;
  onClose: () => void;
}) {
  // What the fields showed at open: only a field changed here is saved, so an
  // untouched one can't overwrite a teammate's edit.
  const opened = { name: props.tag?.name ?? '', description: props.tag?.description ?? '' };
  const [name, setName] = createSignal(opened.name);
  const [description, setDescription] = createSignal(opened.description);
  const [target, setTarget] = createSignal('');
  const targetName = () => props.others.find((tag) => tag.id === target())?.name;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!name().trim()) return;
    const changes = {
      ...(name().trim().toLowerCase() !== opened.name ? { name: name() } : {}),
      ...(description().trim() !== opened.description ? { description: description() } : {}),
    };
    if (Object.keys(changes).length === 0 || (await props.edit.save(changes))) props.onClose();
  };

  return (
    <>
      <Show when={props.editing}>
        <Dialog open title="Edit tag" onClose={() => props.onClose()}>
          <form class="flex flex-col gap-orb-3" onSubmit={save}>
            <Field label="Name">
              <Input maxlength={24} required value={name()} onInput={setName} />
            </Field>
            <Field label="Description" hint="Scope, conventions, when to use it.">
              <Textarea rows={3} maxlength={500} value={description()} onInput={setDescription} />
            </Field>
            <Show when={props.edit.error()}>
              <p role="alert" class="text-orb-sm text-orb-danger">
                {props.edit.error()}
              </p>
            </Show>
            <div class="flex justify-end">
              <Button type="submit" busy={props.edit.busy()} disabled={props.offline}>
                Save
              </Button>
            </div>
          </form>
        </Dialog>
      </Show>

      <Show when={props.merging}>
        <Dialog
          open
          title={`Merge #${props.tag?.name ?? ''} into…`}
          onClose={() => props.onClose()}
          actions={
            <>
              <Button variant="ghost" onClick={() => props.onClose()}>
                Cancel
              </Button>
              <Button
                variant="danger"
                busy={props.edit.busy()}
                disabled={props.offline || !targetName()}
                onClick={() =>
                  void props.edit.merge(target(), targetName()!).then((done) => {
                    if (done) props.onClose();
                  })
                }
              >
                Merge
              </Button>
            </>
          }
        >
          <Select
            aria-label="Merge into tag"
            value={target()}
            options={[
              { value: '', label: 'Choose a tag…' },
              ...props.others.map((tag) => ({ value: tag.id, label: `#${tag.name}` })),
            ]}
            onChange={setTarget}
          />
          <p class="mt-orb-3">
            {props.edit.cards() === null
              ? 'Its cards'
              : `${props.edit.cards()} card${props.edit.cards() === 1 ? '' : 's'}`}{' '}
            and every mention move to the tag you choose, and #{props.tag?.name} disappears.
          </p>
          <p class="mt-orb-2 text-orb-text-2">This can't be undone.</p>
          <Show when={props.edit.error()}>
            <p role="alert" class="mt-orb-2 text-orb-sm text-orb-danger">
              {props.edit.error()}
            </p>
          </Show>
        </Dialog>
      </Show>
    </>
  );
}
