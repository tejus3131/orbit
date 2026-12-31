// The ways in that leave the sign-in page: the passkey, and Google or GitHub.
// Which one was pressed, and what became of it.
import { revalidate, useNavigate } from '@solidjs/router';
import { createSignal, flush, onSettled } from 'solid-js';

import { errorMessage } from '../../lib/error-message';
import { passkeysSupported, signInWithPasskey } from '../../lib/passkey';
import { createPasskeyAutofillGate } from '../../lib/passkey-autofill';
import { browserClient } from '../../lib/supabase-client';
import { track } from '../../lib/telemetry';
import type { Provider } from './AuthForms';

export function createDoors(options: {
  /** The page's own action to Google or GitHub: a component calls no server. */
  provider: {
    onSettled: (tell: (submission: { error?: unknown }) => void) => unknown;
  };
  /** Where to land. */
  next: () => string;
  onNotice: (text: string | null) => void;
}) {
  const navigate = useNavigate();
  // Busy tracks the passkey ceremony and the way to Google or GitHub — the
  // link request's in-flight state is the router's own `aria-busy` on the form (a signal written
  // while the router runs an action settles with it, so it could never
  // paint in flight).
  const [busy, setBusy] = createSignal<false | 'passkey' | 'signed-in' | Provider>(false);
  // Written before the router starts the action, which would hold it back.
  const nowBusy = (what: false | 'passkey' | 'signed-in' | Provider) => {
    setBusy(what);
    flush();
  };
  const going = () => {
    const what = busy();
    return what === 'google' || what === 'github' ? what : null;
  };
  const [cancelled, setCancelled] = createSignal(false);

  const usePasskey = async () => {
    autofill.stop();
    setCancelled(false);
    options.onNotice(null);
    if (!passkeysSupported() || !browserClient()) {
      options.onNotice('Passkeys are unavailable in this browser — email a link instead.');
      return;
    }
    nowBusy('passkey');
    const result = await signInWithPasskey();
    // Signed in, it stays busy: the app is on its way.
    nowBusy(result.ok ? 'signed-in' : false);
    if (!result.ok) {
      // A dismissal is not an error: say so quietly and leave the form
      // ready for another try (or the email fallback).
      setCancelled(result.cancelled === true);
      options.onNotice(result.cancelled ? null : (result.error ?? 'Passkey sign-in failed.'));
      return;
    }
    // The ceremony wrote the session cookies; the page's cached queries
    // still think this visitor is signed out (me/workspaces were read
    // before the session existed) — refresh them BEFORE navigating, or
    // the landing renders one more time and the dashboard needs a manual
    // reload.
    revalidate('me');
    revalidate('workspaces');
    // Land where the flow asked (invite acceptance) or home.
    track('signed_in_with_passkey', { how: 'button' });
    navigate(options.next());
  };

  // Passkey autofill (#110): the gate owns the conditional request —
  // start once the screen is up, abort on any explicit take-over, and
  // only act on a resolution the person actually caused. The rules and
  // their reasons live with the gate (src/lib/passkey-autofill.ts).
  const autofill = createPasskeyAutofillGate({
    onSignedIn: () => {
      nowBusy('signed-in');
      // Same landing as the button: refresh the cached signed-out
      // queries before navigating, or the dashboard needs a reload.
      revalidate('me');
      revalidate('workspaces');
      track('signed_in_with_passkey', { how: 'autofill' });
      navigate(options.next());
    },
    onFailed: (message) => options.onNotice(message),
  });

  // The way to Google or GitHub ended here after all: a refusal, or Back
  // brought the page out of the browser's memory with its button still busy.
  options.provider.onSettled((submission) => {
    if (submission.error) {
      setBusy(false);
      options.onNotice(errorMessage(submission.error, 'Could not start that sign-in. Try again.'));
    }
  });
  onSettled(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  });

  return { busy, going, nowBusy, cancelled, autofill, usePasskey };
}
