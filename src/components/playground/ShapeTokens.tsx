// The rest of the token page: type and radius.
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
const RADIUS = [
  'rounded-orb-xs',
  'rounded-orb-sm',
  'rounded-orb-md',
  'rounded-orb-lg',
  'rounded-orb-full',
];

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
    </>
  );
}
