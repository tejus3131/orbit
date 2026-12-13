// The tag page's header: the tag, what it means, the cards that carry it,
// and for owners/admins an Edit dialog (name and description) and merge.
import { Show, createSignal } from 'solid-js';

import { EmptyState } from '../ui/States';
import { PanelBoundary } from '../PanelBoundary';
import { OfflineNote } from '../OfflineNote';
import { Button, buttonClass } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Field, Input, Textarea } from '../ui/Input';
import { Menu } from '../ui/Popover';
import { Select } from '../ui/Select';
import type { TagEntity } from '../../lib/entity-store';
import type { createTagEdit } from './tag-edit';

export function TagHeader(props: {
  tag: TagEntity | null;
  /** The other tags of the workspace — merge targets. */
  others: { id: string; name: string }[];
  isAdmin: boolean;
  offline: boolean;
  edit: ReturnType<typeof createTagEdit>;
}) {
  const [editing, setEditing] = createSignal(false);
  const [merging, setMerging] = createSignal(false);
  const [name, setName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [target, setTarget] = createSignal('');
  const targetName = () => props.others.find((tag) => tag.id === target())?.name;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (!name().trim()) return;
    const changes = {
      ...(name().trim().toLowerCase() !== props.tag?.name ? { name: name() } : {}),
      ...(description().trim() !== props.tag?.description ? { description: description() } : {}),
    };
    if (Object.keys(changes).length === 0 || (await props.edit.save(changes))) setEditing(false);
  };

  return (
    // L5 rule 7 (card #118): the header sits in its own panel boundary.
    <PanelBoundary name="tag" route="tag">
      <Show when={props.tag} fallback={<EmptyState icon="tag" title="Tag not found" />}>
        {(tag) => (
          <header class="mb-orb-5 flex flex-wrap items-start gap-orb-3">
            <div class="min-w-0 flex-1 basis-48">
              <h1 class="truncate text-orb-xl font-semibold">#{tag().name}</h1>
              <p class="text-orb-md text-orb-text-2">
                {tag().description || 'No description yet.'}
              </p>
              <OfflineNote />
            </div>
            <div class="flex gap-orb-2">
              <a
                class={buttonClass('secondary')}
                href={`/search?tag=${encodeURIComponent(tag().name)}`}
              >
                Cards with this tag
              </a>
              <Show when={props.isAdmin}>
                <Button
                  variant="secondary"
                  title="Rename tag"
                  disabled={props.offline}
                  onClick={() => {
                    setName(tag().name);
                    setDescription(tag().description);
                    props.edit.setError(null);
                    setEditing(true);
                  }}
                >
                  Edit
                </Button>
                <Show when={props.others.length > 0}>
                  <Menu
                    variant="ghost"
                    label="Tag actions"
                    button={<Icon name="dots-three" />}
                    items={[
                      {
                        label: 'Merge into…',
                        disabled: props.offline,
                        onSelect: () => {
                          setTarget('');
                          props.edit.setError(null);
                          props.edit.countCards();
                          setMerging(true);
                        },
                      },
                    ]}
                  />
                </Show>
              </Show>
            </div>
          </header>
        )}
      </Show>

      {/* Mounted only while open: a closed dialog's copy would repeat the tag's name. */}
      <Show when={editing()}>
        <Dialog open={editing()} title="Edit tag" onClose={() => setEditing(false)}>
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
              <Button type="submit" disabled={props.offline || props.edit.busy()}>
                Save
              </Button>
            </div>
          </form>
        </Dialog>
      </Show>

      {/* Mounted only while open: a closed dialog's copy would repeat the tag's name. */}
      <Show when={merging()}>
        <Dialog
          open={merging()}
          title={`Merge #${props.tag?.name ?? ''} into…`}
          onClose={() => setMerging(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setMerging(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                disabled={props.offline || props.edit.busy() || !targetName()}
                onClick={() =>
                  void props.edit.merge(target(), targetName()!).then((done) => {
                    if (done) setMerging(false);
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
    </PanelBoundary>
  );
}
