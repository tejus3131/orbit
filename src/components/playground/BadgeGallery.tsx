// Extracted from the playground component registry (card #137): the
// Badge gallery page. The registry stays a wiring file (L5 rule 6);
// the JSX is the registry's, verbatim.
import { For } from 'solid-js';

import { Badge } from '../ui/Badge';
import { Row, ThemePair } from './GalleryParts';

export function BadgeGallery() {
  return (
    <Row label="The 8 perceptually even hues — light and dark hold contrast">
      <ThemePair>
        {() => (
          <div class="flex flex-wrap gap-2">
            <For each={[1, 2, 3, 4, 5, 6, 7, 8] as const}>
              {(hue) => <Badge hue={hue}>hue {hue}</Badge>}
            </For>
          </div>
        )}
      </ThemePair>
    </Row>
  );
}
