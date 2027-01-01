// Who a message is for: the names chosen stand in the field itself, and everybody
// to choose from is listed right under it. Typing finds somebody, Enter takes the
// one that is marked, Backspace in an empty field takes the last one out.
import { For, Show, createSignal, createUniqueId, flush } from 'solid-js';

import type { Member } from '../../lib/workspaces';
import { AssigneeAvatar } from '../board/AssigneeAvatar';
import { ChipRemove } from '../ui/ChipRemove';
import { EntityChip } from '../ui/EntityChip';
import { Icon } from '../ui/Icon';

const nameOf = (member: Member) => member.display_name ?? member.email ?? 'member';

export function PeopleField(props: {
  label: string;
  people: readonly Member[];
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}) {
  const id = createUniqueId();
  let field!: HTMLInputElement;
  const [text, setText] = createSignal('');
  const [at, setAt] = createSignal(0);
  const found = () => {
    const wanted = text().trim().toLowerCase().replace(/^@/, '');
    return props.people.filter((one) => nameOf(one).toLowerCase().includes(wanted));
  };
  const picked = () =>
    props.chosen.flatMap((of) => props.people.find((one) => one.person_id === of) ?? []);
  const without = (of: string) => props.chosen.filter((other) => other !== of);
  const toggle = (of: string) => {
    props.onChange(props.chosen.includes(of) ? without(of) : [...props.chosen, of]);
    setText('');
    setAt(0);
    field.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    // The signals trail the keystroke before this one.
    flush();
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    const all = found();
    if (step && all.length > 0) {
      setAt((now) => (now + step + all.length) % all.length);
      flush();
      document.getElementById(`${id}-${at()}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter' && all[at()]) toggle(all[at()]!.person_id);
    else if (event.key === 'Backspace' && !text() && props.chosen.length > 0)
      props.onChange(props.chosen.slice(0, -1));
    else return;
    event.preventDefault();
  };

  return (
    <div class="flex flex-col gap-orb-2">
      <div
        class="flex min-h-(--orb-control-md) flex-wrap items-center gap-orb-1 rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-2 py-orb-1 focus-within:border-orb-accent-strong pointer-coarse:min-h-11"
        onClick={() => field.focus()}
      >
        <For each={picked()} keyed={(one) => one.person_id}>
          {(one) => (
            <EntityChip
              entity={{ kind: 'person', label: nameOf(one()), src: one().avatar_url ?? undefined }}
            >
              <ChipRemove
                label={`Take out ${nameOf(one())}`}
                onRemove={() => props.onChange(without(one().person_id))}
              />
            </EntityChip>
          )}
        </For>
        <input
          ref={field}
          data-orb
          type="text"
          role="combobox"
          aria-label={props.label}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={id}
          aria-activedescendant={found().length > 0 ? `${id}-${at()}` : undefined}
          autocomplete="off"
          autofocus
          placeholder={props.chosen.length > 0 ? 'Add somebody else' : 'Type a name'}
          class="min-w-32 flex-1 bg-transparent py-orb-1 text-orb-md text-orb-text outline-none placeholder:text-orb-text-3 pointer-coarse:text-base"
          value={text()}
          onInput={(event) => {
            setText(event.currentTarget.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <Show
        when={found().length > 0}
        fallback={
          <p class="px-orb-2 py-orb-2 text-orb-sm text-orb-text-2">
            {props.people.length === 0
              ? 'Nobody else is in this workspace yet.'
              : 'Nobody with that name.'}
          </p>
        }
      >
        <ul
          id={id}
          role="listbox"
          aria-label="People"
          aria-multiselectable="true"
          class="-mx-orb-2 max-h-56 overflow-y-auto"
          // As tall as the whole list, so that typing does not move the buttons.
          style={{ 'min-height': `min(14rem, ${props.people.length * 2.5}rem)` }}
          // The field keeps the focus, so typing goes on after a click.
          onMouseDown={(event) => event.preventDefault()}
        >
          <For each={found()} keyed={(one) => one.person_id}>
            {(one, index) => {
              const on = () => props.chosen.includes(one().person_id);
              return (
                <li
                  id={`${id}-${index()}`}
                  role="option"
                  aria-selected={on() ? 'true' : 'false'}
                  class={[
                    'flex min-h-10 cursor-pointer items-center gap-orb-3 rounded-orb-sm px-orb-2 text-orb-md pointer-coarse:min-h-11',
                    { 'bg-orb-bg-2': at() === index() },
                  ]}
                  onPointerMove={() => setAt(index())}
                  onClick={() => toggle(one().person_id)}
                >
                  <AssigneeAvatar teamId={one().person_id} members={props.people as Member[]} />
                  <span class="min-w-0 flex-1 truncate">{nameOf(one())}</span>
                  <Show when={on()}>
                    <Icon name="check" />
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}
