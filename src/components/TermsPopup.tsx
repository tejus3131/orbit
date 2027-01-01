// The terms changed since someone agreed to them (ADR-0064). Over the page they
// opened, so that they go on right there.
import { Show, createSignal } from 'solid-js';

import type { MeProfile, signOut } from '../lib/auth';
import { brand } from '../lib/brand';
import { acceptNewTerms } from '../lib/consent-answer';
import { errorMessage } from '../lib/error-message';
import { PRIVACY, TERMS, USAGE_DATA } from '../lib/nav/addresses';
import { yesIsOutdated } from '../lib/recording-version';
import { useOffline } from '../lib/use-offline';
import { Button } from './ui/Button';
import { Checkbox } from './ui/Choice';
import { Dialog } from './ui/Dialog';
import { WayOut } from './WayOut';

const LINK = 'underline underline-offset-2 hover:text-orb-text';

export function TermsPopup(props: { me: () => MeProfile | null; signOut: typeof signOut }) {
  // The answer could not be saved without a connection, and what is on the device
  // stays readable: it waits.
  const offline = useOffline();
  const [tracking, setTracking] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const asksTracking = () => yesIsOutdated(props.me()?.consent);

  const agree = async () => {
    if (saving()) return;
    setSaving(true);
    setError(null);
    try {
      await acceptNewTerms(asksTracking() ? tracking() : undefined);
    } catch (reason) {
      setError(errorMessage(reason, 'That did not save. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!offline()} required title="Our terms have changed" onClose={() => {}}>
      {/* The first focus, so that it is not on a link. */}
      <p tabindex="-1" autofocus class="text-orb-text-2 outline-none">
        To go on, please agree to the new{' '}
        <a href={TERMS} target="_blank" class={LINK}>
          Terms
        </a>{' '}
        and{' '}
        <a href={PRIVACY} target="_blank" class={LINK}>
          Privacy Policy
        </a>
        .
      </p>
      <Show when={asksTracking()}>
        <div class="mt-orb-4">
          <Checkbox
            long
            label={
              <span>
                Keep helping to make {brand.name} better{' '}
                <span class="text-orb-text-3">(optional)</span>
              </span>
            }
            checked={tracking()}
            onChange={setTracking}
          />
          <p class="pl-6 text-orb-sm text-orb-text-2">
            You let us record how you use it. What we record has changed: your name now goes with
            it. So we ask again.{' '}
            <a href={USAGE_DATA} target="_blank" class={LINK}>
              How it works
            </a>
          </p>
        </div>
      </Show>
      <Show when={error()}>
        <p role="alert" class="mt-orb-3 text-orb-danger">
          {error()}
        </p>
      </Show>
      <div class="mt-orb-4 flex flex-col">
        <Button size="lg" busy={saving()} onClick={() => void agree()}>
          {saving() ? 'Saving…' : 'Agree and continue'}
        </Button>
      </div>
      <WayOut email={props.me()?.email ?? ''} signOut={props.signOut} />
    </Dialog>
  );
}
