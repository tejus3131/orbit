// The rest of the token page: type, radius and elevation.
import { For } from 'solid-js';

import { Row } from './GalleryParts';

const TYPE_SCALE = [
  'text-orb-xs',
  'text-orb-sm',
  'text-orb-md',
  'text-orb-base',
  'text-orb-lg',
  'text-orb-xl',
  'text-orb-2xl',
];
const RADIUS = ['rounded-orb-sm', 'rounded-orb-md', 'rounded-orb-lg', 'rounded-orb-full'];

export function ShapeTokens() {
  return (
    <>
      <Row label="Type scale">
        <For each={TYPE_SCALE}>
          {(cls) => <p class={['w-full', cls]}>{cls} — The quick brown fox jumps over the dog</p>}
        </For>
      </Row>
      <Row label="Radius">
        <For each={RADIUS}>
          {(cls) => (
            <div class={[cls, 'border border-orb-line bg-orb-bg-1 px-3 py-2 text-orb-xs']}>
              {cls}
            </div>
          )}
        </For>
      </Row>
      <Row label="Elevation">
        <div class="rounded-orb-sm bg-orb-surface px-3 py-2 text-orb-xs shadow-orb-1">shadow-1</div>
        <div class="rounded-orb-sm bg-orb-surface px-3 py-2 text-orb-xs shadow-orb-2">shadow-2</div>
      </Row>
    </>
  );
}
