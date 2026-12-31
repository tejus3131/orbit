// What the consent page becomes once the person has chosen (journeys: G2).
// The form is gone for good, whatever the agent's app does next: a desktop app
// opens over the browser and leaves this tab standing, and a tab that still
// shows the question reads as if nothing happened (ADR-0044).
import { Show, onSettled } from 'solid-js';

import { brand } from '../../lib/brand';
import { buttonClass } from '../ui/Button';
import { OrbitMark, type OrbitMarkState } from '../ui/OrbitMark';

export type ConsentPhase =
  /** The code is being made. */
  | 'saving'
  /** Allowed; the tick has a moment to be seen. */
  | 'allowed'
  /** The app was called, and this tab is still here. */
  | 'handed-over'
  /** The page was opened again after an answer; the code is not kept. */
  | 'answered'
  | 'denied';

const MARK: Record<ConsentPhase, OrbitMarkState> = {
  saving: 'saving',
  allowed: 'success',
  'handed-over': 'success',
  answered: 'still',
  denied: 'still',
};

export function ConsentOutcome(props: {
  phase: ConsentPhase;
  /** The app that asked: "Claude", or "your app" when its address says nothing. */
  app: string;
  /** The callback with the code in it; it works once, for ten minutes. */
  returnTo: string | null;
}) {
  let heading!: HTMLHeadingElement;
  // The button that was pressed is gone, so focus goes to the answer.
  onSettled(() => heading.focus({ preventScroll: true }));

  const title = () =>
    ({
      saving: 'Allowing access…',
      allowed: 'Access allowed',
      'handed-over': 'Access allowed',
      answered: 'You already answered this request',
      denied: 'Nothing was shared',
    })[props.phase];
  const text = () =>
    ({
      saving: 'This takes a moment.',
      allowed: `Taking you back to ${props.app}…`,
      'handed-over': `Carry on in ${props.app}. You can close this tab.`,
      answered: `If ${props.app} isn’t connected, start again from there.`,
      denied: `Request denied. ${props.app === 'your app' ? 'The app' : props.app} can’t see or change anything in ${brand.name}. You can close this tab.`,
    })[props.phase];

  return (
    <div class="flex min-h-[60dvh] flex-col items-center justify-center gap-orb-3 text-center">
      <OrbitMark state={MARK[props.phase]} size={112} />
      <div role="status" class="flex flex-col items-center gap-orb-1">
        <h1 ref={heading} tabindex={-1} class="mt-orb-3 text-orb-xl font-semibold outline-none">
          {title()}
        </h1>
        <p class="max-w-sm text-orb-base text-orb-text-2">{text()}</p>
      </div>
      <Show when={props.phase === 'handed-over' && props.returnTo}>
        {(href) => (
          <div class="mt-orb-3 flex flex-col items-center gap-orb-2">
            <a href={href()} class={buttonClass('primary', 'lg')}>
              Open {props.app}
            </a>
            <p class="text-orb-sm text-orb-text-3">Only needed if it didn’t open by itself.</p>
          </div>
        )}
      </Show>
      <Show when={props.phase !== 'saving' && props.phase !== 'allowed'}>
        <a href="/home" class={buttonClass('ghost', 'lg')}>
          Go to {brand.name}
        </a>
      </Show>
    </div>
  );
}
