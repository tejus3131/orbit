// Pick a workspace hue: eight presets, and a slider that moves only the hue,
// so no choice can make the app unreadable.
import { For, Show, createUniqueId } from 'solid-js';

import { HUE_PRESETS, themeVars } from '../../lib/accent';
import { Icon } from './Icon';

/** A colour that is only shown, with its name. */
export function Swatch(props: { hue: number }) {
  return (
    <span class="inline-flex items-center gap-orb-2 text-orb-sm text-orb-text-2">
      <span
        aria-hidden="true"
        class="size-5 rounded-orb-full"
        style={{ 'background-color': themeVars(props.hue)['--orb-accent'] }}
      />
      {HUE_PRESETS.find((preset) => preset.hue === props.hue)?.name ?? `Hue ${props.hue}`}
    </span>
  );
}

export function ColorPicker(props: {
  label: string;
  /** The words above say it already: keep the name for screen readers. */
  labelHidden?: boolean;
  value: number;
  /** Every step, also while the slider moves. */
  onChange: (hue: number) => void;
  /** The choice is made: a preset, or the slider let go. */
  onCommit?: (hue: number) => void;
  /** Set when picking is not possible right now, and say why. */
  disabledReason?: string;
}) {
  const name = createUniqueId();
  return (
    <fieldset disabled={props.disabledReason !== undefined} class="disabled:opacity-50">
      <legend
        class={props.labelHidden ? 'sr-only' : 'mb-orb-2 text-orb-xs font-medium text-orb-text-2'}
      >
        {props.label}
      </legend>
      <div class="flex flex-wrap gap-orb-2">
        <For each={HUE_PRESETS}>
          {(preset) => (
            <label class="relative inline-flex cursor-pointer" title={preset.name}>
              <input
                type="radio"
                data-orb=""
                name={name}
                aria-label={preset.name}
                checked={props.value === preset.hue}
                onChange={() => {
                  props.onChange(preset.hue);
                  props.onCommit?.(preset.hue);
                }}
                class="peer sr-only"
              />
              <span
                class="flex size-7 items-center justify-center rounded-orb-full border-2 border-transparent text-orb-on-accent peer-checked:border-orb-text peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-orb-accent-strong"
                style={{ 'background-color': themeVars(preset.hue)['--orb-accent'] }}
              >
                <Show when={props.value === preset.hue}>
                  <Icon name="check" />
                </Show>
              </span>
            </label>
          )}
        </For>
      </div>
      <label class="mt-orb-2 flex items-center gap-orb-2 text-orb-sm text-orb-text-2">
        Hue
        <input
          type="range"
          data-orb=""
          min="0"
          max="359"
          value={props.value}
          onInput={(event) => props.onChange(Number(event.currentTarget.value))}
          onChange={(event) => props.onCommit?.(Number(event.currentTarget.value))}
          class="accent-orb-accent-strong"
        />
        <output class="w-8 tabular-nums">{props.value}</output>
      </label>
      <Show when={props.disabledReason}>
        <p class="mt-orb-1 text-orb-xs text-orb-text-2">{props.disabledReason}</p>
      </Show>
    </fieldset>
  );
}
