// What the question says. Its own chunk: most visits never show it.
import { Show, createSignal } from 'solid-js';

import { brand } from '../lib/brand';
import { answerTracking } from '../lib/consent-answer';
import { USAGE_DATA } from '../lib/nav/addresses';
import { useOffline } from '../lib/use-offline';
import { Button } from './ui/Button';

export function TrackingNoticeView(props: { again: boolean; onClose: () => void }) {
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const offline = useOffline();
  const answer = async (on: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await answerTracking(on, props.again ? 'again' : 'visitor');
      props.onClose();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const disabled = () => busy() || (props.again && offline());
  return (
    <section
      aria-label="How your use is recorded"
      class="fixed inset-x-orb-3 bottom-orb-3 z-[60] rounded-orb-lg border border-orb-line-2 bg-orb-surface p-orb-4 text-orb-md text-orb-text shadow-orb-3 sm:right-auto sm:w-96"
    >
      <h2 class="font-semibold">Help make {brand.name} better?</h2>
      <p class="mt-orb-1 text-orb-text-2">
        May we record how you use it{props.again ? ', with your name' : ''}: pages, clicks, errors,
        and the screen with all text hidden? Never what you write, and we never sell it.{' '}
        <a href={USAGE_DATA} class="underline underline-offset-2 hover:text-orb-text">
          How it works
        </a>
      </p>
      <Show when={failed()}>
        <p role="alert" class="mt-orb-2 text-orb-danger">
          That did not save. Try again.
        </p>
      </Show>
      <div class="mt-orb-3 flex flex-wrap gap-orb-2">
        <Button variant="secondary" disabled={disabled()} onClick={() => void answer(true)}>
          Allow
        </Button>
        <Button variant="secondary" disabled={disabled()} onClick={() => void answer(false)}>
          Don’t allow
        </Button>
      </div>
    </section>
  );
}
