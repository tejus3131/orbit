// The playground's light/dark and hue switch. It re-themes the whole page
// the way a workspace theme will, saves nothing, and puts the viewer's own
// theme back on leaving.
import { For, createSignal, onSettled } from 'solid-js';

import { DEFAULT_HUE, applyAccent, clearAccent } from '../../lib/accent';
import { applyTheme, readThemeCookieClient } from '../../lib/theme';
import { ColorPicker } from '../ui/ColorPicker';

type Mode = 'light' | 'dark';

// Module state, so the choice holds while moving between playground pages.
const chosen: { hue: number; mode: Mode | null } = { hue: DEFAULT_HUE, mode: null };

export function ThemeControls() {
  const [hue, setHue] = createSignal(chosen.hue);
  const [mode, setMode] = createSignal<Mode>(chosen.mode ?? 'light');

  const pickHue = (next: number) => {
    chosen.hue = next;
    setHue(next);
    applyAccent(next, document.documentElement);
  };
  const pickMode = (next: Mode) => {
    chosen.mode = next;
    setMode(next);
    applyTheme(next);
  };

  onSettled(() => {
    const root = document.documentElement;
    pickMode(chosen.mode ?? (root.classList.contains('dark') ? 'dark' : 'light'));
    applyAccent(chosen.hue, root);
    return () => {
      clearAccent(root);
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
      <ColorPicker label="Workspace colour" value={hue()} onChange={pickHue} />
    </div>
  );
}
