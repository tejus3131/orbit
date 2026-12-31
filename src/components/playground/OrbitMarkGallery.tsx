// The mark's states and the pages they are for (ADR-0044).
import { For, Show, createSignal } from 'solid-js';

import { ConsentOutcome, type ConsentPhase } from '../authorize/ConsentOutcome';
import { Button } from '../ui/Button';
import { OrbitMark, type OrbitMarkState } from '../ui/OrbitMark';
import { Row, ThemePair } from './GalleryParts';

const STATES: OrbitMarkState[] = ['still', 'loading', 'saving', 'success', 'issue', 'offline'];
const PHASES: ConsentPhase[] = ['saving', 'allowed', 'handed-over', 'answered', 'denied'];

export function OrbitMarkGallery() {
  // A new number remounts the marks, which replays what plays once.
  const [turn, setTurn] = createSignal(1);
  const [saved, setSaved] = createSignal(false);
  return (
    <>
      <div class="mb-orb-4">
        <Button variant="secondary" onClick={() => setTurn((n) => n + 1)}>
          Play again
        </Button>
      </div>
      <Row label="States">
        <Show when={turn()} keyed>
          {(_turn) => (
            <ThemePair>
              {() => (
                <div class="grid grid-cols-3 gap-orb-4">
                  <For each={STATES}>
                    {(state) => (
                      <div class="flex flex-col items-center gap-orb-2 text-orb-sm">
                        <OrbitMark state={state} size={88} />
                        {state}
                      </div>
                    )}
                  </For>
                </div>
              )}
            </ThemePair>
          )}
        </Show>
      </Row>
      <Row label="Saving, then done — the same mark finishes filling">
        <OrbitMark state={saved() ? 'success' : 'saving'} size={88} />
        <Button variant="secondary" onClick={() => setSaved((was) => !was)}>
          {saved() ? 'Save again' : 'It worked'}
        </Button>
      </Row>
      <Row label="After a consent request is answered">
        <div class="grid w-full grid-cols-1 gap-orb-3 md:grid-cols-2">
          <For each={PHASES}>
            {(phase) => (
              <div class="rounded-orb-md border border-orb-line">
                <ConsentOutcome phase={phase} app="Claude" returnTo="/playground" />
              </div>
            )}
          </For>
        </div>
      </Row>
    </>
  );
}
