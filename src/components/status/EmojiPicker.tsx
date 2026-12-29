// The emoji of a status: a button that shows the chosen one and opens a grid
// to pick from. Arrow keys move in the grid, so Tab crosses it in one step.
import { For, Show, createSignal, untrack } from 'solid-js';

import { Button } from '../ui/Button';
import { Popover } from '../ui/Popover';
import { COLUMNS, EMOJI } from './emoji';

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowLeft: -1,
  ArrowDown: COLUMNS,
  ArrowUp: -COLUMNS,
};

export function EmojiPicker(props: { value: string; onPick: (emoji: string) => void }) {
  // The one emoji Tab stops at: the chosen one, or the first.
  const [at, setAt] = createSignal(
    untrack(() =>
      Math.max(
        0,
        EMOJI.findIndex(([emoji]) => emoji === props.value),
      ),
    ),
  );
  const pick = (from: HTMLElement, emoji: string) => {
    props.onPick(emoji);
    from.closest<HTMLElement>('[popover]')?.hidePopover?.();
  };
  const move = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    const next = at() + step;
    if (next < 0 || next >= EMOJI.length) return;
    setAt(next);
    event.currentTarget.querySelectorAll('button')[next]?.focus();
  };

  return (
    <Popover
      variant="ghost"
      size="sm"
      label={props.value ? `Status emoji: ${props.value}` : 'Choose an emoji'}
      button={
        <span class={['text-orb-lg', props.value ? '' : 'opacity-50 grayscale']}>
          {props.value || '🙂'}
        </span>
      }
    >
      <div
        role="group"
        aria-label="Emoji"
        class="grid max-h-56 grid-cols-7 overflow-y-auto"
        onKeyDown={move}
      >
        <For each={EMOJI}>
          {([emoji, name], index) => (
            <button
              type="button"
              aria-label={name}
              title={name}
              aria-pressed={props.value === emoji ? 'true' : 'false'}
              tabindex={at() === index() ? 0 : -1}
              // Opening the popup moves here, and closing it moves back.
              autofocus={at() === index()}
              onClick={(event) => {
                setAt(index());
                pick(event.currentTarget, emoji);
              }}
              class={[
                'grid h-8 place-items-center rounded-orb-sm text-orb-lg outline-none pointer-coarse:h-11',
                'hover:bg-orb-bg-2 focus-visible:bg-orb-sel',
                props.value === emoji ? 'bg-orb-sel' : '',
              ]}
            >
              {emoji}
            </button>
          )}
        </For>
      </div>
      <Show when={props.value}>
        <div class="mt-orb-2">
          <Button variant="ghost" size="sm" onClick={(event) => pick(event.currentTarget, '')}>
            No emoji
          </Button>
        </div>
      </Show>
    </Popover>
  );
}
