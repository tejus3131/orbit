// What a card links to, and the way to add an address. Used by the open card and
// by the form for a new one.
import { For, Show } from 'solid-js';

import type { CardView } from '../../lib/boards';
import { linkKey, linkLabel, type CardLink } from '../../lib/card-links';
import { ChipRemove } from '../ui/ChipRemove';
import { Picker } from '../ui/Picker';
import { LinkChip } from './CardMarks';

/** Why this address cannot be a link here, if it cannot. */
export function linkProblem(raw: string, cards: CardView[], selfId?: string): string | null {
  const key = linkKey(raw);
  if (!key) return 'Paste a web address that starts with https://';
  const other = cards.find(
    (card) =>
      card.id !== selfId && !card.resolved_at && card.links?.some((link) => link.key === key),
  );
  return other ? `This link is already on #${other.number} “${other.title}”.` : null;
}

export function LinkPicker(props: {
  links: CardLink[];
  canEdit: boolean;
  /** Answers with what is wrong with the address, if anything. */
  onAdd: (url: string) => string | null;
  onRemove: (url: string) => void;
}) {
  const remove = (key: string) => {
    const link = props.links.find((entry) => entry.key === key);
    if (link) props.onRemove(link.url);
  };
  return (
    <>
      <For each={props.links}>
        {(link) => (
          <LinkChip link={link}>
            <Show when={props.canEdit}>
              <ChipRemove
                label={`Remove link ${link.url}`}
                onRemove={() => props.onRemove(link.url)}
              />
            </Show>
          </LinkChip>
        )}
      </For>
      <Show when={props.canEdit}>
        <Picker
          label="Add a link"
          compact={props.links.length > 0}
          placeholder="Paste a link…"
          empty="A pull request, a document, any web address"
          options={props.links.map((link) => ({ id: link.key, label: linkLabel(link) }))}
          chosen={props.links.map((link) => link.key)}
          onToggle={remove}
          createLabel={(typed) => `Add ${typed}`}
          onCreate={(typed) =>
            props.links.some((link) => link.key === linkKey(typed))
              ? 'This link is already here.'
              : props.onAdd(typed)
          }
          createOnLeave
        />
      </Show>
    </>
  );
}
