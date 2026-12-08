// The colour half of the token page: every role, from the live variables.
import { For } from 'solid-js';

import { Row } from './GalleryParts';

const GROUPS = [
  ['Surfaces', ['bg', 'surface', 'bg-1', 'bg-2', 'sel', 'line', 'line-2']],
  ['Text', ['text', 'text-2', 'text-3']],
  [
    'Accent, from the hue',
    ['accent', 'accent-hover', 'accent-pressed', 'on-accent', 'accent-strong', 'accent-text'],
  ],
  [
    'Status, fixed',
    ['danger', 'danger-tint', 'danger-solid', 'warning', 'warning-tint', 'success'],
  ],
  ['Status, continued', ['success-tint', 'info', 'info-tint']],
  ['Tags, fixed', ['tag-1', 'tag-2', 'tag-3', 'tag-4', 'tag-5', 'tag-6', 'tag-7', 'tag-8']],
] as const;

export function ColorTokens() {
  return (
    <For each={GROUPS}>
      {([label, names]) => (
        <Row label={label}>
          <For each={names}>
            {(name) => (
              <div class="flex items-center gap-2">
                <span
                  class="h-8 w-12 rounded-orb-sm border border-orb-line"
                  style={{ 'background-color': `var(--orb-${name})` }}
                />
                <code class="text-orb-xs text-orb-text-2">{name}</code>
              </div>
            )}
          </For>
        </Row>
      )}
    </For>
  );
}
