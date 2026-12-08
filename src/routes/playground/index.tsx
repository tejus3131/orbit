import type { RouteDefinition } from '@solidjs/router';

import { playgroundPreload } from './guard';
import { PlaygroundHeading, PlaygroundShell, LifecycleTag } from './shell';
import { ComponentList } from './component-registry';
import { brand } from '../../lib/brand';

export const route = {
  preload: playgroundPreload,
} satisfies RouteDefinition;

export default function PlaygroundIndex() {
  return (
    <PlaygroundShell>
      <PlaygroundHeading
        title={`${brand.name} playground`}
        note="The real production components and tokens, side by side, from synthetic fixtures. Previewing a variant here never changes anyone's production assignment."
      />
      <section>
        <h2 class="mb-orb-2 text-orb-md font-semibold uppercase tracking-wider text-orb-text-3">
          Components
        </h2>
        <ComponentList />
      </section>
      <section class="mt-orb-6">
        <h2 class="mb-orb-2 text-orb-md font-semibold uppercase tracking-wider text-orb-text-3">
          Foundations
        </h2>
        <a
          href="/playground/tokens"
          class="flex items-center justify-between rounded-orb-md border border-orb-line px-orb-3 py-orb-2 text-orb-md hover:bg-orb-bg-1"
        >
          <span class="font-medium">Token sets</span>
          <LifecycleTag status="shipping" />
        </a>
      </section>
    </PlaygroundShell>
  );
}
