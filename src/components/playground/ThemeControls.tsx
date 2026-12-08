// The playground's light/dark and hue switch. It re-themes the whole page
// the way a workspace theme will, saves nothing, and puts the viewer's own
// theme back on leaving.
import { For, createSignal, onSettled } from 'solid-js';

import { DEFAULT_HUE, HUE_PRESETS, applyAccent, clearAccent, themeVars } from '../../lib/accent';
import { applyTheme, readThemeCookieClient } from '../../lib/theme';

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
    <div class="mt-3 flex flex-wrap items-center gap-3 text-orb-md">
      <div role="group" aria-label="Mode" class="flex gap-1">
        <For each={['light', 'dark'] as const}>
          {(option) => (
            <button
              type="button"
              aria-pressed={mode() === option ? 'true' : 'false'}
              class={[
                'rounded-orb-sm px-2 py-1 font-medium capitalize text-orb-text',
                { 'bg-orb-sel': mode() === option },
              ]}
              onClick={() => pickMode(option)}
            >
              {option}
            </button>
          )}
        </For>
      </div>
      <div role="group" aria-label="Workspace colour" class="flex gap-1">
        <For each={HUE_PRESETS}>
          {(preset) => (
            <button
              type="button"
              aria-label={preset.name}
              title={preset.name}
              aria-pressed={hue() === preset.hue ? 'true' : 'false'}
              class={[
                'size-6 rounded-orb-full border-2 outline-offset-2',
                hue() === preset.hue ? 'border-orb-text' : 'border-transparent',
              ]}
              style={{ 'background-color': themeVars(preset.hue)['--orb-accent'] }}
              onClick={() => pickHue(preset.hue)}
            />
          )}
        </For>
      </div>
      <label class="flex items-center gap-2 text-orb-text-2">
        Hue
        <input
          type="range"
          min="0"
          max="359"
          data-orb=""
          value={hue()}
          onInput={(event) => pickHue(Number(event.currentTarget.value))}
        />
        <output class="w-8 tabular-nums">{hue()}</output>
      </label>
    </div>
  );
}
