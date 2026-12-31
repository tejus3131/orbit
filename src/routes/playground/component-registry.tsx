// The playground's component catalogue: every page renders the SAME
// production implementations the app imports (never a parallel copy),
// side by side with their states. Fixtures are synthetic; interactions
// are display-only. The pages themselves are panels in
// components/playground/ (card #137) — this file is the wiring: the
// page index, the list, and each entry's render composition.
import { For } from 'solid-js';
import type { JSX } from '@solidjs/web';

import { BadgeGallery } from '../../components/playground/BadgeGallery';
import { ButtonGallery } from '../../components/playground/ButtonGallery';
import { EmailGallery } from '../../components/playground/EmailGallery';
import { IconGallery } from '../../components/playground/IconGallery';
import { InputGallery } from '../../components/playground/InputGallery';
import { MotionGallery } from '../../components/playground/MotionGallery';
import { NavigationGallery } from '../../components/playground/NavigationGallery';
import { OrbitMarkGallery } from '../../components/playground/OrbitMarkGallery';
import { OverlayGallery } from '../../components/playground/OverlayGallery';
import { StatusPagesGallery } from '../../components/playground/StatusPagesGallery';
import { SurfaceGallery } from '../../components/playground/SurfaceGallery';
import { SyncChipGallery } from '../../components/playground/SyncChipGallery';
import { TagChipGallery } from '../../components/playground/TagChipGallery';
import { FixtureContext } from './fixtures';
import { LifecycleTag } from './shell';

/** The catalogue's index list — the gallery index and the components
 *  index render the SAME list (one source; they used to be two copies
 *  that could drift). */
export function ComponentList() {
  return (
    <ul class="grid grid-cols-1 gap-orb-2 sm:grid-cols-2">
      <For each={Object.entries(PAGES) as [string, PlaygroundPage][]}>
        {([name, page]: [string, PlaygroundPage]) => (
          <li>
            <a
              href={`/playground/components/${name}`}
              class="flex items-center justify-between rounded-orb-md border border-orb-line px-orb-3 py-orb-2 text-orb-md hover:bg-orb-bg-1"
            >
              <span class="font-medium">{page.title}</span>
              <LifecycleTag status={page.status} />
            </a>
          </li>
        )}
      </For>
    </ul>
  );
}

export type PlaygroundPage = {
  title: string;
  status: 'exploration' | 'candidate' | 'shipping' | 'retired';
  render: () => JSX.Element;
};

export const PAGES: Record<string, PlaygroundPage> = {
  icon: {
    title: 'Icon',
    status: 'candidate',
    render: () => <IconGallery />,
  },
  motion: {
    title: 'Elevation and motion',
    status: 'candidate',
    render: () => <MotionGallery />,
  },
  mark: {
    title: 'The mark, loading and consent',
    status: 'candidate',
    render: () => <OrbitMarkGallery />,
  },
  button: {
    title: 'Button',
    status: 'shipping',
    render: () => <ButtonGallery />,
  },
  input: {
    title: 'Form controls',
    status: 'shipping',
    render: () => <InputGallery />,
  },
  badge: {
    title: 'Badges, chips, avatars, waiting',
    status: 'shipping',
    render: () => <BadgeGallery />,
  },
  overlay: {
    title: 'Menu, popover, dialog, sheet, toast',
    status: 'candidate',
    render: () => <OverlayGallery />,
  },
  navigation: {
    title: 'Tabs, selection, states, colour picker',
    status: 'candidate',
    render: () => <NavigationGallery />,
  },
  surface: {
    title: 'Surface',
    status: 'candidate',
    render: () => <SurfaceGallery />,
  },
  'tag-chip': {
    title: 'TagChip (the L5 worked example)',
    status: 'shipping',
    // The seeded store wraps the panel here: FixtureContext is a
    // routes-layer fixture, and the gallery panel stays a component.
    render: () => (
      <FixtureContext>
        <TagChipGallery />
      </FixtureContext>
    ),
  },
  emails: {
    title: 'Emails',
    status: 'shipping',
    render: () => <EmailGallery />,
  },
  'status-pages': {
    title: 'StatusPage (the failure faces)',
    status: 'shipping',
    render: () => <StatusPagesGallery />,
  },
  'sync-chip': {
    title: 'SyncStatusChip + PendingBadge (the pending-changes UI)',
    status: 'shipping',
    render: () => <SyncChipGallery />,
  },
};
