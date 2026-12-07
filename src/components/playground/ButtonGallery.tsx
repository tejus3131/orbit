// Extracted from the playground component registry (card #137): the
// Button gallery page. The registry stays a wiring file (L5 rule 6);
// the JSX is the registry's, verbatim.
import { For } from 'solid-js';

import { Button, type ButtonVariant } from '../ui/Button';
import { Row, ThemePair } from './GalleryParts';

const BUTTON_VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger'];

export function ButtonGallery() {
  return (
    <>
      <Row label="Variants — the 60/30/10 discipline (accent on primary only)">
        <For each={BUTTON_VARIANTS}>
          {(variant) => <Button variant={variant}>{variant}</Button>}
        </For>
      </Row>
      <Row label="Sizes">
        <Button size="sm">Small</Button>
        <Button size="md">Medium</Button>
      </Row>
      <Row label="States — hover, focus-visible (keyboard), disabled">
        <Button>Hover me</Button>
        <span class="text-orb-xs text-orb-text-3">← tab into the next one</span>
        <Button onClick={() => {}}>Focus target</Button>
        <Button disabled>Disabled</Button>
      </Row>
      <Row label="Themes — light and dark read the same tokens">
        <ThemePair>
          {() => (
            <>
              <Button>Primary</Button>
              <Button variant="secondary">Secondary</Button>
            </>
          )}
        </ThemePair>
      </Row>
    </>
  );
}
