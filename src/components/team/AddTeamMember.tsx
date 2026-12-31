// Adding people to a team: one button, a field to find them by name or email,
// and a press adds. It stays open, so several people are several presses.
import { For, Show, createSignal, createUniqueId, flush } from 'solid-js';

import type { Member } from '../../lib/workspaces';
import { Avatar } from '../ui/Avatar';
import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { POPUP, place } from '../ui/Popover';
import { CONTROL } from '../ui/styles';

const nameOf = (member: Member) => member.display_name || member.email || 'Someone';

export function AddTeamMember(props: {
  /** The people of the workspace who are not on the team. */
  people: Member[];
  disabled: boolean;
  onAdd: (userId: string) => void;
}) {
  const id = createUniqueId();
  let button!: HTMLButtonElement;
  let popup!: HTMLDivElement;
  let field!: HTMLInputElement;
  const [query, setQuery] = createSignal('');
  const [at, setAt] = createSignal(0);

  const found = () => {
    const wanted = query().trim().toLowerCase();
    return props.people.filter((person) =>
      `${person.display_name ?? ''} ${person.email ?? ''}`.toLowerCase().includes(wanted),
    );
  };
  const active = () => Math.min(at(), found().length - 1);
  const option = (index: number) => `${id}-${index}`;

  const add = (person: Member | undefined) => {
    if (!person) return;
    props.onAdd(person.user_id);
    setQuery('');
    setAt(0);
    field.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') add(found()[active()]);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const count = found().length;
      if (count === 0) return;
      setAt((active() + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
      flush();
      document.getElementById(option(active()))?.scrollIntoView({ block: 'nearest' });
    } else return;
    event.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        popovertarget={id}
        disabled={props.disabled}
        class={buttonClass('secondary')}
      >
        <Icon name="plus" />
        Add people
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        class={[POPUP, 'w-80 max-w-[calc(100vw-1rem)] p-orb-2']}
        onToggle={() => {
          if (!popup.matches(':popover-open')) return;
          setQuery('');
          setAt(0);
          place(button, popup);
          field.focus();
        }}
      >
        <input
          ref={field}
          data-orb=""
          type="text"
          role="combobox"
          aria-label="Find someone to add"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={`${id}-list`}
          aria-activedescendant={found().length > 0 ? option(active()) : undefined}
          autocomplete="off"
          placeholder="Name or email"
          class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2']}
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setAt(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="People"
          class="mt-orb-1 max-h-64 overflow-y-auto"
        >
          <For each={found()} keyed={(person) => person.user_id}>
            {(person, index) => (
              <li
                id={option(index())}
                role="option"
                aria-selected={index() === active() ? 'true' : 'false'}
                class={[
                  'flex cursor-pointer items-center gap-orb-2 rounded-orb-sm px-orb-2 py-orb-1 pointer-coarse:min-h-11',
                  { 'bg-orb-bg-2': index() === active() },
                ]}
                onPointerMove={() => setAt(index())}
                onClick={() => add(person())}
              >
                <Avatar name={nameOf(person())} src={person().avatar_url ?? undefined} size={24} />
                <span class="min-w-0">
                  <span class="block truncate text-orb-md text-orb-text">{nameOf(person())}</span>
                  <span class="block truncate text-orb-sm text-orb-text-2">{person().email}</span>
                </span>
              </li>
            )}
          </For>
        </ul>
        <Show when={found().length === 0}>
          <p role="status" class="px-orb-2 py-orb-2 text-orb-md text-orb-text-2">
            {props.people.length === 0
              ? 'Everyone in the workspace is on this team.'
              : 'Nobody here has that name.'}
          </p>
        </Show>
      </div>
    </>
  );
}
