// The theme choice UI: a segmented System / Light / Dark control. The
// choice applies instantly and the save happens in the background — a
// failure reverts and surfaces inline, matching the board engine's feel.
import { revalidate } from '@solidjs/router';
import { Show, createSignal, For } from 'solid-js';

import { saveTheme, applyTheme, writeThemeCookie, type Theme, THEMES } from '../lib/theme';
import { errorMessage } from '../lib/error-message';
import { FOCUS } from './ui/styles';

const THEME_META: Record<Theme, { label: string; hint: string }> = {
  system: { label: 'System', hint: 'Match this device' },
  light: { label: 'Light', hint: 'Always light' },
  dark: { label: 'Dark', hint: 'Always dark' },
};

export function ThemePicker(props: { theme: () => Theme }) {
  const [saving, setSaving] = createSignal<Theme | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const pick = async (theme: Theme) => {
    if (theme === props.theme() || saving()) return;
    const previous = props.theme();
    setError(null);
    setSaving(theme);
    applyTheme(theme); // instant, everywhere on this device
    writeThemeCookie(theme);
    try {
      await saveTheme(theme); // database is the source of truth
      revalidate('me'); // refresh the profile choice for every consumer
    } catch (err) {
      applyTheme(previous); // revert on failure — the engine way
      writeThemeCookie(previous);
      setError(errorMessage(err, 'Could not save your theme'));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div>
      <div
        role="radiogroup"
        aria-label="Theme"
        class="inline-flex gap-1 rounded-orb-md border border-orb-line bg-orb-bg-1 p-1"
      >
        <For each={THEMES}>
          {(theme) => (
            <button
              type="button"
              role="radio"
              aria-checked={props.theme() === theme ? 'true' : 'false'}
              title={THEME_META[theme].hint}
              class={[
                'h-(--orb-control-md) rounded-orb-sm border px-orb-3 text-orb-md font-medium pointer-coarse:min-h-11',
                FOCUS,
                props.theme() === theme
                  ? 'border-orb-accent-strong bg-orb-sel text-orb-text'
                  : 'border-transparent text-orb-text-2 hover:bg-orb-bg-2',
              ]}
              onClick={() => void pick(theme)}
            >
              {THEME_META[theme].label}
            </button>
          )}
        </For>
      </div>
      <Show when={error()}>
        <p role="alert" class="mt-orb-2 text-orb-md text-orb-danger">
          {error()}
        </p>
      </Show>
    </div>
  );
}
