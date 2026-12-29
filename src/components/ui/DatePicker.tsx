// A day: a button that shows it and opens a month. Arrow keys move by a day or
// a week, Page Up and Page Down by a month, so Tab crosses the grid in one step.
import { For, createSignal, createUniqueId, flush, untrack } from 'solid-js';

import { IconButton } from './Button';
import { Icon } from './Icon';
import { POPUP, place } from './Popover';
import { CONTROL } from './styles';
import { addDays, addMonths, dateOf, dayLabel, dayOf, weeksOf } from './times';

const STEPS: Record<string, (day: string) => string> = {
  ArrowRight: (day) => addDays(day, 1),
  ArrowLeft: (day) => addDays(day, -1),
  ArrowDown: (day) => addDays(day, 7),
  ArrowUp: (day) => addDays(day, -7),
  PageDown: (day) => addMonths(day, 1),
  PageUp: (day) => addMonths(day, -1),
};

export function DatePicker(props: {
  label: string;
  value: string;
  /** Days before this one cannot be chosen. */
  min?: string;
  disabled?: boolean;
  onChange: (day: string) => void;
}) {
  const id = createUniqueId();
  let button!: HTMLButtonElement;
  let popup!: HTMLDivElement;
  const chosen = () => (dateOf(props.value) ? props.value : dayOf(new Date()));
  // The day Tab stops at; its month is the one on show.
  const [at, setAt] = createSignal(untrack(chosen));
  const month = () => at().slice(0, 7);
  const tooEarly = (day: string) => props.min !== undefined && day < props.min;

  const goTo = (day: string, focus: boolean) => {
    setAt(tooEarly(day) ? props.min! : day);
    if (!focus) return;
    flush();
    popup.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  };
  const pick = (day: string) => {
    props.onChange(day);
    popup.hidePopover?.();
    button.focus();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        popovertarget={id}
        disabled={props.disabled}
        aria-haspopup="dialog"
        aria-label={`${props.label}: ${dayLabel(props.value) || 'not chosen'}`}
        class={[
          CONTROL,
          'flex h-(--orb-control-md) items-center justify-between gap-orb-2 border-orb-line-2 text-left hover:bg-orb-bg-2',
        ]}
      >
        <span class="truncate">{dayLabel(props.value) || 'Choose a day'}</span>
        <span class="shrink-0 text-orb-text-2">
          <Icon name="calendar-blank" />
        </span>
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={props.label}
        class={[POPUP, 'p-orb-3']}
        onToggle={() => {
          if (!popup.matches(':popover-open')) return;
          goTo(chosen(), true);
          place(button, popup);
        }}
      >
        <div class="mb-orb-2 flex items-center justify-between">
          <IconButton
            icon="caret-left"
            size="sm"
            label="Previous month"
            disabled={props.min !== undefined && month() <= props.min.slice(0, 7)}
            onClick={() => goTo(addMonths(at(), -1), false)}
          />
          <span aria-live="polite" class="text-orb-md font-medium">
            {dateOf(at())!.toLocaleDateString([], { month: 'long', year: 'numeric' })}
          </span>
          <IconButton
            icon="caret-right"
            size="sm"
            label="Next month"
            onClick={() => goTo(addMonths(at(), 1), false)}
          />
        </div>
        <div aria-hidden="true" class="grid grid-cols-7 text-center text-orb-xs text-orb-text-3">
          <For each={weeksOf('2024-01-01')[0]!}>
            {(day) => (
              <span class="py-1">
                {dateOf(day)!.toLocaleDateString([], { weekday: 'short' }).slice(0, 2)}
              </span>
            )}
          </For>
        </div>
        <div
          role="group"
          aria-label="Days"
          class="grid grid-cols-7"
          onKeyDown={(event) => {
            const step = STEPS[event.key];
            if (!step) return;
            event.preventDefault();
            goTo(step(at()), true);
          }}
        >
          <For each={weeksOf(at()).flat()}>
            {(day) => (
              <button
                type="button"
                aria-label={dateOf(day)!.toLocaleDateString([], { dateStyle: 'full' })}
                aria-pressed={props.value === day ? 'true' : 'false'}
                aria-current={day === dayOf(new Date()) ? 'date' : undefined}
                tabindex={at() === day ? 0 : -1}
                disabled={tooEarly(day)}
                onClick={() => pick(day)}
                class={[
                  'grid size-8 place-items-center rounded-orb-sm border text-orb-md tabular-nums outline-none pointer-coarse:size-10',
                  'enabled:hover:bg-orb-bg-2 focus-visible:border-orb-accent-strong disabled:opacity-40',
                  props.value === day
                    ? 'border-orb-accent-strong bg-orb-sel font-semibold'
                    : 'border-transparent',
                  day.startsWith(month()) ? 'text-orb-text' : 'text-orb-text-3',
                  day === dayOf(new Date()) ? 'font-semibold underline underline-offset-4' : '',
                ]}
              >
                {Number(day.slice(8))}
              </button>
            )}
          </For>
        </div>
      </div>
    </>
  );
}
