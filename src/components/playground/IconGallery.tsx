import { For } from 'solid-js';

import { Icon } from '../ui/Icon';
import { ICON_PATHS, type IconName } from '../ui/icon-paths';
import { Row } from './GalleryParts';

const NAMES = Object.keys(ICON_PATHS) as IconName[];

export function IconGallery() {
  return (
    <>
      <Row label="All icons, 20px">
        <For each={NAMES}>
          {(name) => (
            <div class="flex w-24 flex-col items-center gap-1 text-orb-text">
              <Icon name={name} size={20} />
              <code class="text-orb-xs text-orb-text-3">{name}</code>
            </div>
          )}
        </For>
      </Row>
      <Row label="Sizes: 16 by default, 20 in the rail and headers, 32 for empty states">
        <Icon name="tray" />
        <Icon name="tray" size={20} />
        <Icon name="tray" size={32} />
      </Row>
    </>
  );
}
