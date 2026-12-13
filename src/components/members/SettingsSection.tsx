// One block of workspace settings: a title, what it means, its controls.
import type { ParentProps } from 'solid-js';

import { Surface } from '../ui/Surface';

export function SettingsSection(props: ParentProps & { title: string; hint?: string }) {
  return (
    <section class="mt-orb-4">
      <Surface>
        <div class="p-orb-4">
          <h2 class="text-orb-md font-semibold">{props.title}</h2>
          <p class="text-orb-sm text-orb-text-2">{props.hint}</p>
          <div class="mt-orb-3">{props.children}</div>
        </div>
      </Surface>
    </section>
  );
}
