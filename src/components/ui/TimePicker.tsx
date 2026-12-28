// A time: type it any way people write one, or pick a half hour from the list.
import { For, createSignal, createUniqueId, flush } from 'solid-js';

import { POPUP, place } from './Popover';
import { CONTROL } from './styles';
import { HALF_HOURS, readTime, timeLabel } from './times';

export function TimePicker(props: {
  label: string;
  value: string;
  /** The field may be left empty. */
  optional?: boolean;
  disabled?: boolean;
  onChange: (time: string) => void;
}) {
  const id = createUniqueId();
  let field!: HTMLInputElement;
  let list!: HTMLDivElement;
  const [open, setOpen] = createSignal(false);
  /** What is being typed; null shows the value. */
  const [draft, setDraft] = createSignal<string | null>(null);
  /** The row the arrow keys are on. */
  const [at, setAt] = createSignal(0);

  const goTo = (index: number) => {
    setAt(index);
    flush();
    const row = list.children[index] as HTMLElement | undefined;
    if (row) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
  };
  /** The row of a time, or the next one after it. */
  const rowOf = (time: string) => {
    const next = HALF_HOURS.findIndex((one) => one >= time);
    return next < 0 ? HALF_HOURS.length - 1 : next;
  };
  const show = () => {
    if (open() || props.disabled) return;
    setOpen(true);
    list.showPopover?.();
    place(field, list);
    goTo(rowOf(props.value || '09:00'));
  };
  const hide = () => {
    setOpen(false);
    if (list.matches(':popover-open')) list.hidePopover();
  };
  const pick = (time: string) => {
    setDraft(null);
    hide();
    if (time !== props.value) props.onChange(time);
  };
  /** Take what was typed; what is no time brings the old one back. */
  const settle = () => {
    const typed = draft();
    if (typed === null) return hide();
    if (!typed.trim() && props.optional) return pick('');
    pick(readTime(typed) ?? props.value);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open()) return show();
      const next = at() + (event.key === 'ArrowDown' ? 1 : -1);
      setDraft(null);
      goTo((next + HALF_HOURS.length) % HALF_HOURS.length);
    } else if (event.key === 'Enter' && open()) {
      // The list takes this one; the form gets the next.
      event.preventDefault();
      if (draft() === null) pick(HALF_HOURS[at()]!);
      else settle();
    } else if (event.key === 'Escape' && open()) {
      // Closes the list, not the dialog around it.
      event.preventDefault();
      event.stopPropagation();
      setDraft(null);
      hide();
    }
  };

  return (
    <>
      <input
        ref={field}
        type="text"
        data-orb=""
        role="combobox"
        autocomplete="off"
        aria-label={props.label}
        aria-expanded={open() ? 'true' : 'false'}
        aria-controls={id}
        aria-activedescendant={open() && draft() === null ? `${id}-${at()}` : undefined}
        disabled={props.disabled}
        placeholder="Time"
        value={draft() ?? timeLabel(props.value)}
        onFocus={(event) => event.currentTarget.select()}
        onClick={show}
        onInput={(event) => {
          const typed = event.currentTarget.value;
          setDraft(typed);
          show();
          const time = readTime(typed);
          if (time) goTo(rowOf(time));
        }}
        onKeyDown={onKeyDown}
        onBlur={settle}
        class={[CONTROL, 'h-(--orb-control-md) border-orb-line-2 tabular-nums']}
      />
      <div
        ref={list}
        id={id}
        popover="manual"
        role="listbox"
        aria-label={props.label}
        class={[POPUP, 'max-h-56 w-32 overflow-y-auto p-orb-1']}
        // Keeps the focus in the field, so a click here isn't a blur.
        onMouseDown={(event) => event.preventDefault()}
      >
        <For each={HALF_HOURS}>
          {(time, index) => (
            <div
              id={`${id}-${index()}`}
              role="option"
              aria-selected={props.value === time ? 'true' : 'false'}
              onClick={() => pick(time)}
              class={[
                'flex h-8 cursor-pointer items-center rounded-orb-sm border px-orb-2 text-orb-md tabular-nums hover:bg-orb-bg-2 pointer-coarse:h-11',
                props.value === time
                  ? 'border-orb-accent-strong bg-orb-sel font-medium'
                  : 'border-transparent',
                at() === index() && props.value !== time ? 'bg-orb-sel' : '',
              ]}
            >
              {timeLabel(time)}
            </div>
          )}
        </For>
      </div>
    </>
  );
}
