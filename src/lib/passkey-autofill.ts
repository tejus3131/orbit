// The sign-in screen's passkey-autofill gate (#110). A CONDITIONAL
// WebAuthn request rides the email field's autofill: the browser offers
// passkeys while the person types, no modal, no visible UI of ours. The
// gate owns the three rules the screen must not have to remember:
//   - START once, feature-detected; unsupported browsers never see it.
//   - A STOP LATCHES, wherever it lands (a form submit, the passkey
//     button, the screen unmounting). WebAuthn forbids a conditional
//     request colliding with an explicit ceremony, and a stop landing
//     mid-probe (or mid-challenge-fetch) must hold — or a late start
//     begins a fresh ceremony no one can abort; against an e2e virtual
//     authenticator that ever-pending request tears the browser context
//     down at close.
//   - A RESULT, success or failure, only counts when the person engaged
//     the sign-in field.
//     A conditional pick can only come through the field's autofill,
//     which no browser offers before the field is focused or typed
//     into; a resolution with no field engagement was never a pick —
//     acting on it would sign the visitor in and leave the screen
//     before they chose anything (observed with a CDP virtual
//     authenticator whose auto-resolved ceremony navigated away
//     mid-journey). Such a resolution is ignored and the door latches
//     shut; the explicit doors stay as they were.
import {
  passkeyAutofillAvailable,
  passkeyAutofillSupported,
  signInWithPasskeyAutofill,
} from './passkey';
import { browserClient } from './supabase-client';

/** What the screen does with a conditional resolution, genuine or not. */
export type AutofillGateHandlers = {
  /** A real pick signed the visitor in — land them, same as the button. */
  onSignedIn: () => void;
  /** The person picked a passkey but sign-in still failed — explain inline. */
  onFailed: (message: string) => void;
};

export type PasskeyAutofillGate = {
  /** The email field was focused or typed into — a pick became possible. */
  markFieldEngaged: () => void;
  /** An explicit flow took over (or the screen unmounted): latch shut. */
  stop: () => void;
  /** Begin the conditional request (once the screen is up). */
  start: () => Promise<void>;
};

export function createPasskeyAutofillGate(handlers: AutofillGateHandlers): PasskeyAutofillGate {
  let abort: AbortController | undefined;
  let stopped = false;
  let fieldEngaged = false;

  function stop(): void {
    stopped = true;
    abort?.abort();
    abort = undefined;
  }

  async function start(): Promise<void> {
    if (stopped || abort || !passkeyAutofillSupported() || !browserClient()) return;
    if (!(await passkeyAutofillAvailable())) return;
    // The probe yielded: an explicit flow may have taken over (or the
    // screen unmounted) meanwhile — never start a ceremony then.
    if (stopped || abort) return;
    const controller = new AbortController();
    abort = controller;
    const result = await signInWithPasskeyAutofill(controller.signal);
    if (abort !== controller) return; // aborted or restarted meanwhile
    abort = undefined;
    if (!fieldEngaged) {
      // Not a pick (nor a failure the person caused) — the offer never
      // showed. The door latches shut, silently.
      stop();
      return;
    }
    if (stopped) return;
    // The resolution's continuation is a microtask, and it lands
    // whenever the browser schedules it — including inside the flush of
    // a navigation already in flight (the email form's redirect to
    // ?sent=1). The handlers insert DOM (the landing's navigate, the
    // failure's alert); an insert interleaved with the route swap makes
    // Solid's region insertion throw NotFoundError, and the route
    // boundary replaces the screen with a 500. So the outcome is parked
    // here and released on a later macrotask — after every flush of the
    // resolution's tick has drained. The latch re-check drops an
    // outcome whose stop landed meanwhile (a take-over won the race).
    setTimeout(() => {
      if (stopped || abort) return;
      if (result.ok) handlers.onSignedIn();
      else if (!result.cancelled) {
        // The person picked a passkey and sign-in still failed (an
        // expired challenge after a long-idle prompt, a server refusal)
        // — that deserves the inline explanation. Everything else (the
        // abort, the browser's own dismissals) stays silent.
        handlers.onFailed(result.error ?? 'Passkey sign-in failed.');
      }
    }, 0);
  }

  return {
    markFieldEngaged: () => {
      fieldEngaged = true;
    },
    stop,
    start,
  };
}
