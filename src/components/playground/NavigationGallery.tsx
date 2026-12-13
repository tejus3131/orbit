// Tabs, selection, the empty and failed states, and the colour picker.
import { For, createSignal } from 'solid-js';

import { DEFAULT_HUE } from '../../lib/accent';
import { Button } from '../ui/Button';
import { ColorPicker } from '../ui/ColorPicker';
import { Icon } from '../ui/Icon';
import { EmptyState, ErrorState } from '../ui/States';
import { Tabs } from '../ui/Tabs';
import { Row } from './GalleryParts';

const PLACES = ['Home', 'Roadmap', 'Marketing'];

export function NavigationGallery() {
  const [tab, setTab] = createSignal('details');
  const [place, setPlace] = createSignal('Roadmap');
  const [hue, setHue] = createSignal(DEFAULT_HUE);
  return (
    <>
      <Row label="Tabs">
        <div class="w-full max-w-md">
          <Tabs
            label="Card"
            value={tab()}
            onChange={setTab}
            tabs={[
              { id: 'details', label: 'Details' },
              { id: 'comments', label: 'Comments', count: 4 },
              { id: 'activity', label: 'Activity' },
            ]}
          >
            The {tab()} panel.
          </Tabs>
        </div>
      </Row>
      <Row label="Selection — grey, with an accent bar">
        <div class="w-56 rounded-orb-md bg-orb-bg-1 p-1">
          <For each={PLACES}>
            {(name) => (
              <button
                type="button"
                aria-current={place() === name ? 'page' : undefined}
                onClick={() => setPlace(name)}
                class={[
                  'flex h-8 w-full items-center gap-2 rounded-orb-sm border-l-2 px-2 text-orb-md text-orb-text',
                  place() === name
                    ? 'border-orb-accent-strong bg-orb-sel font-medium'
                    : 'border-transparent hover:bg-orb-bg-2',
                ]}
              >
                <Icon name={name === 'Home' ? 'house' : 'kanban'} />
                {name}
              </button>
            )}
          </For>
        </div>
      </Row>
      <Row label="Empty and failed never look alike">
        <EmptyState
          title="No cards yet"
          body="Add the first thing to do."
          action={<Button size="sm">Add a card</Button>}
        />
        <ErrorState
          title="Search didn’t work"
          body="Your boards are safe."
          errorId="7F3A"
          onRetry={() => {}}
        />
      </Row>
      <Row label="Colour picker, and offline">
        <ColorPicker label="Colour here" value={hue()} onChange={setHue} />
        <ColorPicker
          label="Offline"
          value={hue()}
          onChange={setHue}
          disabledReason="You’re offline. Reconnect to change the colour."
        />
      </Row>
    </>
  );
}
