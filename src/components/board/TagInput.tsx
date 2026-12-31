// A card's tags, and the list to pick them from. The vocabulary resolves from
// the entity store (#136, ui-data rule 1): `tagsOfWorkspace` is the one place a
// tag's name lives, so a rename or a create on another surface shows here in one
// frame. The workspaceTags prop answers only until the workspace snapshot lands.
import { For, Show } from 'solid-js';

import { findOrCreateTag } from '../../lib/boards';
import { useEntities } from '../../lib/entity-store';
import { errorMessage } from '../../lib/error-message';
import { tagPath } from '../../lib/nav/addresses';
import { TagChip, tagHue } from '../TagChip';
import { ChipRemove } from '../ui/ChipRemove';
import { Picker } from '../ui/Picker';

type Tag = { id: string; name: string };

const clean = (typed: string) =>
  typed.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-').slice(0, 24);

export function TagInput(props: {
  tags: Tag[];
  workspaceTags?: Tag[];
  workspaceId: string;
  canEdit: boolean;
  /** Names lead to the tag's page, and have a hover card where one is listening. */
  links?: boolean;
  onChange: (tags: Tag[]) => void;
}) {
  const entities = useEntities();
  const vocabulary = () =>
    props.workspaceId ? entities.tagsOfWorkspace(props.workspaceId) : (props.workspaceTags ?? []);
  const has = (id: string) => props.tags.some((tag) => tag.id === id);
  const without = (id: string) => props.tags.filter((tag) => tag.id !== id);
  const add = ({ id, name }: Tag) => {
    if (!has(id)) props.onChange([...props.tags, { id, name }]);
  };
  const toggle = (id: string) => {
    const tag = vocabulary().find((entry) => entry.id === id);
    if (has(id)) props.onChange(without(id));
    else if (tag) add(tag);
  };
  const create = async (typed: string) => {
    const name = clean(typed);
    try {
      // An existing name is answered from the store, without a request.
      add(
        vocabulary().find((tag) => tag.name === name) ??
          (await findOrCreateTag(props.workspaceId, name, '')),
      );
      return null;
    } catch (error) {
      return errorMessage(error, 'Could not create the tag. Try again.');
    }
  };

  return (
    <>
      <For each={props.tags}>
        {(tag) => (
          <span class="inline-flex max-w-full" data-tag-id={props.links ? tag.id : undefined}>
            <TagChip
              tagId={tag.id}
              fallbackName={tag.name}
              variant="drawer"
              href={
                props.links && props.workspaceId ? tagPath(props.workspaceId, tag.id) : undefined
              }
            >
              <Show when={props.canEdit}>
                <ChipRemove
                  label={`Remove #${tag.name}`}
                  onRemove={() => props.onChange(without(tag.id))}
                />
              </Show>
            </TagChip>
          </span>
        )}
      </For>
      <Show
        when={props.canEdit}
        fallback={
          <Show when={props.tags.length === 0}>
            <span class="text-orb-text-2">None</span>
          </Show>
        }
      >
        <Picker
          label="Add a tag"
          compact={props.tags.length > 0}
          placeholder="Find or create a tag…"
          empty="No tags yet. Type a name to create one"
          options={vocabulary().map((tag) => ({
            id: tag.id,
            label: `#${tag.name}`,
            hint: 'description' in tag ? String(tag.description ?? '') : '',
            lead: () => (
              <span
                aria-hidden="true"
                class="size-2 shrink-0 rounded-orb-full"
                style={{ 'background-color': `var(--orb-tag-${tagHue(tag.id)})` }}
              />
            ),
          }))}
          chosen={props.tags.map((tag) => tag.id)}
          onToggle={toggle}
          createLabel={(typed) => {
            const name = clean(typed);
            return name && !vocabulary().some((tag) => tag.name === name)
              ? `Create #${name}`
              : null;
          }}
          onCreate={create}
        />
      </Show>
    </>
  );
}
