// The one way to choose several things from a list: a search field, the matches
// below it with the chosen ones ticked, and, where that makes sense, a last row
// that adds what was typed. It stays open while you choose. Arrows move, Enter
// chooses, Esc closes.
import type { JSX } from '@solidjs/web';
import { For, Show, createMemo, createSignal, createUniqueId, flush } from 'solid-js';

import { Icon } from './Icon';
import { Input } from './Input';
import { POPUP, place } from './Popover';
import { CONTROL_QUIET } from './styles';

export type PickerOption = {
  id: string;
  label: string;
  /** Quiet words after the label. */
  hint?: string;
  /** A picture or a colour before the label. */
  lead?: () => JSX.Element;
};

/** More than anyone reads through; typing finds the rest. */
const MAX = 100;
const ROW =
  'flex min-h-(--orb-control-md) cursor-pointer items-center gap-orb-2 rounded-orb-sm px-orb-2 text-orb-md pointer-coarse:min-h-11';

export function Picker(props: {
  /** What the button says, and the name of the list. */
  label: string;
  /** Only the plus is shown: what is chosen already stands beside it. */
  compact?: boolean;
  placeholder: string;
  options: readonly PickerOption[];
  chosen: readonly string[];
  onToggle: (id: string) => void;
  /** Said when there is nothing to show. */
  empty: string;
  /** The words of the row that adds what was typed; null for no such row. */
  createLabel?: (typed: string) => string | null;
  /** Adds what was typed. Answers with what is wrong with it, if anything. */
  onCreate?: (typed: string) => string | null | Promise<string | null>;
  /** Leaving the field adds what is in it too, as it does with an address that
   *  was pasted. Esc still drops it. */
  createOnLeave?: boolean;
}) {
  const id = createUniqueId();
  let button!: HTMLButtonElement;
  let popup!: HTMLDivElement;
  const [open, setOpen] = createSignal(false);
  const [text, setText] = createSignal('');
  const [at, setAt] = createSignal(-1);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  const found = createMemo(() => {
    const wanted = text().trim().toLowerCase().replace(/^[#@]/, '');
    return props.options
      .filter((option) => option.label.toLowerCase().includes(wanted))
      .slice(0, MAX);
  });
  const adding = () => (text().trim() ? (props.createLabel?.(text().trim()) ?? null) : null);
  const count = () => found().length + (adding() ? 1 : 0);
  const rowId = (index: number) => `${id}-${index}`;

  const type = (value: string) => {
    setText(value);
    setProblem(null);
    setAt(value.trim() ? 0 : -1);
  };
  const create = async (typed: string) => {
    if (busy() || !props.onCreate) return;
    setBusy(true);
    const wrong = await props.onCreate(typed);
    setBusy(false);
    if (wrong) setProblem(wrong);
    else type('');
  };
  const choose = (index: number, typed: string) => {
    const option = found()[index];
    if (option) {
      props.onToggle(option.id);
      type('');
    } else if (index === found().length && typed) void create(typed);
  };
  const close = () => {
    popup.hidePopover?.();
    button.focus();
  };
  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
    if (event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && count() > 0) {
      setAt((now) => (now < 0 && step < 0 ? count() - 1 : (now + step + count()) % count()));
      flush();
      document.getElementById(rowId(at()))?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      // The signals trail the keystroke before this one.
      flush();
      choose(at(), event.currentTarget.value.trim());
    } else if (event.key === 'Escape') {
      type('');
      flush();
      close();
    } else {
      if (event.key === 'Tab') close();
      return;
    }
    // Handled here: Esc must not also close the card, nor Enter send a form.
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        data-quiet=""
        popovertarget={id}
        aria-haspopup="listbox"
        aria-label={props.label}
        title={props.compact ? props.label : undefined}
        class={[
          CONTROL_QUIET,
          'inline-flex shrink-0 items-center gap-orb-1 text-orb-text-2! hover:text-orb-text! pointer-coarse:min-w-11',
          props.compact ? 'h-6 justify-center px-1!' : 'h-(--orb-control-md)',
        ]}
      >
        <Icon name="plus" />
        <Show when={!props.compact}>{props.label}</Show>
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        class={[POPUP, 'w-72 p-orb-2 text-orb-md']}
        onBeforeToggle={(event) => {
          if (event.newState === 'open') setOpen(true);
          // Now, not after it closed: the press that closes it may be the one
          // that sends the form.
          else if (props.createOnLeave && text().trim()) void create(text().trim());
        }}
        onToggle={(event) => {
          if (event.newState === 'open') {
            place(button, popup);
            popup.querySelector('input')?.focus();
          } else {
            setOpen(false);
            if (!problem()) type('');
          }
        }}
      >
        <Show when={open()}>
          <Input
            role="combobox"
            aria-label={props.label}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={`${id}-list`}
            aria-activedescendant={at() >= 0 && at() < count() ? rowId(at()) : undefined}
            autocomplete="off"
            placeholder={props.placeholder}
            invalid={problem() !== null}
            value={text()}
            onInput={type}
            onKeyDown={onKeyDown}
          />
          <Show when={problem()}>
            <p role="alert" class="px-orb-2 pt-orb-2 text-orb-sm text-orb-danger">
              {problem()}
            </p>
          </Show>
          <Show
            when={count() > 0}
            fallback={
              <p class="px-orb-2 pt-orb-2 pb-orb-1 text-orb-sm text-orb-text-2">{props.empty}</p>
            }
          >
            <ul
              id={`${id}-list`}
              role="listbox"
              aria-label={props.label}
              aria-multiselectable="true"
              class="mt-orb-1 max-h-64 overflow-y-auto"
              // The field keeps the focus, so typing goes on after a click.
              onMouseDown={(event) => event.preventDefault()}
            >
              <For each={found()} keyed={(option) => option.id}>
                {(option, index) => {
                  const chosen = () => props.chosen.includes(option().id);
                  return (
                    <li
                      id={rowId(index())}
                      role="option"
                      aria-selected={chosen() ? 'true' : 'false'}
                      class={[ROW, at() === index() ? 'bg-orb-sel' : 'hover:bg-orb-bg-2']}
                      onClick={() => choose(index(), '')}
                    >
                      {option().lead?.()}
                      <span class="min-w-0 flex-1 truncate">
                        {option().label}
                        <Show when={option().hint}>
                          <span class="ml-orb-2 text-orb-sm text-orb-text-3">{option().hint}</span>
                        </Show>
                      </span>
                      <Show when={chosen()}>
                        <Icon name="check" />
                      </Show>
                    </li>
                  );
                }}
              </For>
              <Show when={adding()}>
                {(words) => (
                  <li
                    id={rowId(found().length)}
                    role="option"
                    aria-selected="false"
                    aria-disabled={busy() ? 'true' : undefined}
                    class={[
                      ROW,
                      at() === found().length ? 'bg-orb-sel' : 'hover:bg-orb-bg-2',
                      { 'opacity-50': busy() },
                    ]}
                    onClick={() => choose(found().length, text().trim())}
                  >
                    <Icon name="plus" />
                    <span class="min-w-0 flex-1 truncate">{words()}</span>
                  </li>
                )}
              </Show>
            </ul>
          </Show>
        </Show>
      </div>
      <Show when={!open() && problem()}>
        <p role="alert" class="w-full text-orb-sm text-orb-danger">
          {problem()}
        </p>
      </Show>
    </>
  );
}
