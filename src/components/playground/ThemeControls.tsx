// The playground's light/dark switch. It saves nothing, and puts the viewer's
// own theme back on leaving.
import { For, createSignal, onSettled } from 'solid-js';

import { applyTheme, readThemeCookieClient } from '../../lib/theme';

type Mode = 'light' | 'dark';

// Module state, so the choice holds while moving between playground pages.
const chosen: { mode: Mode | null } = { mode: null };

export function ThemeControls() {
  const [mode, setMode] = createSignal<Mode>(chosen.mode ?? 'light');

  const pickMode = (next: Mode) => {
    chosen.mode = next;
    setMode(next);
    applyTheme(next);
  };

  onSettled(() => {
    const root = document.documentElement;
    pickMode(chosen.mode ?? (root.classList.contains('dark') ? 'dark' : 'light'));
    return () => {
      applyTheme(readThemeCookieClient());
    };
  });

  return (
    <div class="mt-3 mb-6 flex flex-wrap items-end gap-4">
      <div role="group" aria-label="Mode" class="flex gap-1">
        <For each={['light', 'dark'] as const}>
          {(option) => (
            <button
              type="button"
              aria-pressed={mode() === option ? 'true' : 'false'}
              class={[
                'rounded-orb-sm px-2 py-1 text-orb-md font-medium capitalize text-orb-text',
                { 'bg-orb-sel': mode() === option },
              ]}
              onClick={() => pickMode(option)}
            >
              {option}
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
