// The signed-out sign-in screen (card #223): every visitor is offered
// the same two doors — the one-time email link and the discoverable
// passkey ceremony — with identical behaviour for every address typed
// into the form. The auth module and the passkey helpers are stubbed at
// the module boundary; the email-link form runs through the router's
// real action delegation, so the submit path is the one the browser
// takes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library';
import { createRouter } from '@solidjs/router';

import SignIn from './index';

const stubs = vi.hoisted(() => ({
  me: null as { id: string } | null,
  getMe: vi.fn(),
  signIn: vi.fn(),
  provider: vi.fn(),
  passkey: vi.fn(),
  passkeysSupported: true,
  autofillSupported: false,
  autofill: vi.fn(),
  autofillAvailable: vi.fn(),
}));

vi.mock('../../lib/auth', async () => {
  const { formAction } = await import('@solidjs/router');
  return {
    getMe: stubs.getMe,
    signIn: formAction((data: URLSearchParams) => stubs.signIn(data)),
    signInWithProvider: formAction((data: URLSearchParams) => stubs.provider(data)),
  };
});

vi.mock('../../lib/passkey', () => ({
  passkeysSupported: () => stubs.passkeysSupported,
  signInWithPasskey: () => stubs.passkey(),
  passkeyAutofillSupported: () => stubs.autofillSupported,
  passkeyAutofillAvailable: (...args: unknown[]) => stubs.autofillAvailable(...args),
  signInWithPasskeyAutofill: (...args: unknown[]) => stubs.autofill(...args),
}));

vi.mock('../../lib/supabase-client', () => ({
  // The offline poll reads the channels, and can outlive a test.
  browserClient: () => ({ getChannels: () => [] }),
}));

// A minimal router: the screen's hooks (search params, navigation, the
// action's submission records) need the context, and no route tree
// loads here.
const Router = createRouter({ routes: [] });

const at = (path: string) => window.history.replaceState({}, '', path);

function renderSignIn() {
  return render(() => <Router>{() => <SignIn />}</Router>);
}

/** Hold the next link request open so its in-flight state is visible. */
let releaseLink = (): void => {};
function holdNextLinkRequest(): void {
  stubs.signIn.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        releaseLink = resolve;
      }),
  );
}

beforeEach(() => {
  stubs.me = null;
  stubs.getMe.mockReset().mockImplementation(() => stubs.me);
  stubs.signIn.mockReset();
  stubs.provider.mockReset();
  stubs.passkey.mockReset();
  stubs.autofill.mockReset();
  stubs.autofillAvailable
    .mockReset()
    .mockImplementation(() => Promise.resolve(stubs.autofillSupported));
  stubs.passkeysSupported = true;
  // Autofill is off by default so the conditional request never runs in
  // the screen's other tests; the autofill tests below opt in.
  stubs.autofillSupported = false;
  releaseLink = () => {};
  at('/auth');
});

afterEach(() => {
  cleanup();
});

describe('the sign-in screen', () => {
  it('requests the email link the same way for an existing account and a brand-new address', async () => {
    // An address that already has an account.
    holdNextLinkRequest();
    const existing = renderSignIn();
    const email = existing.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'owner@example.test' } });
    fireEvent.submit(email.form!);
    // In flight: the router holds the form busy until the request settles.
    await waitFor(() => expect(email.form).toHaveAttribute('aria-busy', 'true'));
    expect(existing.queryByRole('alert')).toBeNull();
    releaseLink();
    await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(1));
    expect(stubs.signIn.mock.calls[0]![0].get('email')).toBe('owner@example.test');

    // A brand-new address, on a fresh visit: the same screen, the same
    // request, the same words.
    cleanup();
    holdNextLinkRequest();
    const fresh = renderSignIn();
    const email2 = fresh.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email2, { target: { value: 'first-time-here@example.test' } });
    fireEvent.submit(email2.form!);
    await waitFor(() => expect(email2.form).toHaveAttribute('aria-busy', 'true'));
    expect(fresh.queryByRole('alert')).toBeNull();
    releaseLink();
    await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(2));
    expect(stubs.signIn.mock.calls[1]![0].get('email')).toBe('first-time-here@example.test');

    // The passkey ceremony and the OAuth providers stayed untouched —
    // nothing about the address picked a different door.
    expect(stubs.passkey).not.toHaveBeenCalled();
    expect(stubs.provider).not.toHaveBeenCalled();
  });

  it('carries the return path on the link request (?next=)', async () => {
    at('/auth?next=%2Fb%2Froadmap-9');
    const screen = renderSignIn();
    const hidden = screen.container.querySelector('input[name="next"]') as HTMLInputElement;
    expect(hidden.value).toBe('/b/roadmap-9');
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'owner@example.test' } });
    fireEvent.submit(email.form!);
    await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(1));
    expect(stubs.signIn.mock.calls[0]![0].get('next')).toBe('/b/roadmap-9');
  });

  it('has a form for new people: no passkey, the same doors, the same return path', async () => {
    at('/auth?form=create&next=%2Finvite%2Ftok');
    const screen = renderSignIn();
    expect(screen.queryByRole('button', { name: /passkey/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Continue with GitHub' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/auth?next=%2Finvite%2Ftok',
    );
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'new@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account with email' }));
    await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(1));
    expect(stubs.signIn.mock.calls[0]![0].get('form')).toBe('create');
    expect(stubs.signIn.mock.calls[0]![0].get('next')).toBe('/invite/tok');
  });

  it('creates no account where Orbit is not open, and still signs in', () => {
    document.documentElement.dataset.closed = 'DE';
    at('/auth?form=create');
    const screen = renderSignIn();
    expect(screen.getByText(/isn’t open in Germany/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeInTheDocument();
    // No form for new people, and no link to a page that would not open.
    expect(screen.queryAllByRole('link')).toEqual([]);
    delete document.documentElement.dataset.closed;
  });

  it('shows the "check your inbox" panel once the link is requested (?sent=1)', () => {
    at('/auth?sent=1');
    const screen = renderSignIn();
    expect(screen.getByText('Check your inbox')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('runs the discoverable passkey ceremony with no email involved', async () => {
    let finishPasskey!: (result: { ok: boolean }) => void;
    stubs.passkey.mockImplementationOnce(
      () =>
        new Promise<{ ok: boolean }>((resolve) => {
          finishPasskey = resolve;
        }),
    );
    const screen = renderSignIn();

    // No email typed — the ceremony needs none.
    fireEvent.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Waiting for your passkey…' })).toBeDisabled(),
    );
    finishPasskey({ ok: true });

    expect(stubs.passkey).toHaveBeenCalledWith();
    // The link form stays untouched — the doors are independent.
    expect(stubs.signIn).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe('/open'));
  });

  it('treats a dismissed passkey ceremony as a quiet non-event', async () => {
    stubs.passkey.mockResolvedValueOnce({ ok: false, cancelled: true });
    const screen = renderSignIn();
    fireEvent.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() =>
      expect(screen.getByText(/Cancelled — nothing was signed in/)).toBeInTheDocument(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeEnabled();
  });

  it('offers the email link when this browser cannot run passkeys', async () => {
    stubs.passkeysSupported = false;
    const screen = renderSignIn();
    fireEvent.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Passkeys are unavailable in this browser — email a link instead.',
      ),
    );
    expect(stubs.passkey).not.toHaveBeenCalled();
  });

  it('shows a refused link request in the shared error area and lets the visitor try again', async () => {
    stubs.signIn.mockRejectedValueOnce(new Error('Enter a valid email address'));
    const screen = renderSignIn();
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'not-an-email' } });
    fireEvent.submit(email.form!);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address'),
    );
    expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeEnabled();
  });

  it('sends an already-signed-in visitor back where they came from', async () => {
    at('/auth?next=%2Fb%2Froadmap-9');
    stubs.me = { id: '5eed0000-0000-4000-8000-000000000001' };
    renderSignIn();
    await waitFor(() => expect(window.location.pathname).toBe('/b/roadmap-9'));
  });

  describe('passkey autofill (card #110)', () => {
    it('starts the conditional request on a browser that supports autofill, and only there', async () => {
      stubs.autofillSupported = true;
      stubs.autofill.mockResolvedValue({ ok: false, cancelled: true });
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));

      // The conditional request rides the field's abort signal.
      const signal = stubs.autofill.mock.calls[0]![0] as AbortSignal;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal.aborted).toBe(false);

      // Without the capability, nothing is ever requested — the passkey
      // door stays the button.
      stubs.autofillSupported = false;
      cleanup();
      renderSignIn();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(stubs.autofill).toHaveBeenCalledTimes(1);
    });

    it('aborts the conditional request when the email form is submitted', async () => {
      stubs.autofillSupported = true;
      // A live conditional request stays pending until it is aborted —
      // the mock must too, or the component would have finished it.
      stubs.autofill.mockImplementation(() => new Promise<{ ok: boolean }>(() => {}));
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));
      const signal = stubs.autofill.mock.calls[0]![0] as AbortSignal;

      const email = screen.getByLabelText('Email') as HTMLInputElement;
      fireEvent.input(email, { target: { value: 'owner@example.test' } });
      fireEvent.submit(email.form!);
      await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(1));

      // WebAuthn: a conditional request must never collide with an
      // explicit ceremony — the link form taking over kills it.
      expect(signal.aborted).toBe(true);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('aborts the conditional request when the passkey button takes over', async () => {
      stubs.autofillSupported = true;
      // Pending, like a real conditional request waiting in the field.
      stubs.autofill.mockImplementation(() => new Promise<{ ok: boolean }>(() => {}));
      stubs.passkey.mockResolvedValue({ ok: false, cancelled: true });
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));
      const signal = stubs.autofill.mock.calls[0]![0] as AbortSignal;

      fireEvent.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
      expect(signal.aborted).toBe(true);
    });

    it('signs in through the same landing when a passkey is picked from autofill', async () => {
      at('/auth?next=%2Fb%2Froadmap-9');
      stubs.autofillSupported = true;
      // Hold the conditional request open: the pick happens while it is
      // live, exactly as the browser runs it.
      let finishAutofill!: (result: { ok: boolean }) => void;
      stubs.autofill.mockImplementationOnce(
        () =>
          new Promise<{ ok: boolean }>((resolve) => {
            finishAutofill = resolve;
          }),
      );
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));

      // A pick is only possible after the field was focused — the
      // autofill offer lives on the field.
      fireEvent.focus(screen.getByLabelText('Email'));
      finishAutofill({ ok: true });
      await waitFor(() => expect(window.location.pathname).toBe('/b/roadmap-9'));
    });

    it('ignores a conditional resolution with no field engagement', async () => {
      // The e2e journey's shape (#110): an environment whose
      // authenticator resolves the conditional ceremony the moment it
      // starts, before the person touched anything. Conditional UI only
      // offers passkeys on a focused field, so a resolution without
      // field engagement was never a pick — acting on it would sign the
      // visitor in and leave the screen before they chose anything.
      stubs.autofillSupported = true;
      stubs.autofill.mockResolvedValue({ ok: true });
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));
      // Let any (wrong) navigation the old behaviour would run settle.
      await new Promise((resolve) => setTimeout(resolve, 100));

      // The screen stays put, quietly: no navigation, no error copy.
      expect(window.location.pathname).toBe('/auth');
      expect(screen.queryByRole('alert')).toBeNull();
      // The conditional door latched shut, but every explicit door
      // remains — the journey (or a person) can still sign in.
      expect(screen.getByRole('button', { name: /Sign in with a passkey/ })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeEnabled();
    });

    it('never lands a pick whose ceremony resolves in the tick the form submits', async () => {
      // The production crash: the pick's landing (revalidate + navigate,
      // DOM inserts) resolved as a microtask INSIDE the flush of the
      // email form's redirect, interleaved inserts with the route swap,
      // and the route boundary turned /auth into a 500 instead of
      // "Check your inbox". So the gate parks the outcome and delivers
      // it off the ceremony's tick — and the form's stop (synchronous in
      // onSubmit) wins any race with a delivery not yet made.
      stubs.autofillSupported = true;
      let finishAutofill!: (result: { ok: boolean }) => void;
      stubs.autofill.mockImplementationOnce(
        () =>
          new Promise<{ ok: boolean }>((resolve) => {
            finishAutofill = resolve;
          }),
      );
      stubs.signIn.mockImplementation(
        () => new Promise<void>(() => {}), // the redirect stays in flight
      );
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));
      const email = screen.getByLabelText('Email') as HTMLInputElement;
      fireEvent.focus(email);

      // The pick and the submit in the same tick: the ceremony resolves,
      // the form takes over before the parked delivery can run.
      finishAutofill({ ok: true });
      fireEvent.submit(email.form!);
      await waitFor(() => expect(stubs.signIn).toHaveBeenCalledTimes(1));
      // Let every macrotask of the tick — the parked delivery included —
      // drain against a form whose action never answers.
      await new Promise((resolve) => setTimeout(resolve, 100));

      // The pick never landed: the submit owns the screen, the
      // conditional resolution is dropped whole.
      expect(window.location.pathname).toBe('/auth');
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it("delivers a settled pick off the ceremony's tick, not inside it", async () => {
      // The deferral itself: the ceremony's resolution continuation is a
      // microtask that can land inside the flush of a navigation already
      // in flight; draining the microtask queue alone must NOT carry the
      // landing — the parked delivery runs on the later macrotask.
      stubs.autofillSupported = true;
      let finishAutofill!: (result: { ok: boolean }) => void;
      stubs.autofill.mockImplementationOnce(
        () =>
          new Promise<{ ok: boolean }>((resolve) => {
            finishAutofill = resolve;
          }),
      );
      const screen = renderSignIn();
      await waitFor(() => expect(stubs.autofill).toHaveBeenCalledTimes(1));
      fireEvent.focus(screen.getByLabelText('Email'));

      finishAutofill({ ok: true });
      // Drain microtasks only (the resolution's own tick): no landing yet.
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(window.location.pathname).toBe('/auth');

      // The parked delivery, one macrotask later: the landing lands.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await waitFor(() => expect(window.location.pathname).toBe('/open'));
    });

    // The stop must hold even when it lands while the screen is still
    // awaiting the availability probe: a ceremony started after a stop
    // (a take-over click, the screen unmounting) could never be aborted
    // — against an e2e virtual authenticator it stays pending forever
    // and tears the browser context down at close. So a stop LATCHES:
    // the late probe resolves into a refusal, never a new WebAuthn call.
    describe('a stop that lands mid-probe latches (no late ceremony)', () => {
      /** Hold the availability probe open, like a real async probe. */
      let releaseProbe = (): void => {};
      function holdProbe(): void {
        stubs.autofillAvailable.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              releaseProbe = () => resolve(true);
            }),
        );
      }

      it('never starts the conditional request after the passkey button takes over', async () => {
        stubs.autofillSupported = true;
        stubs.autofill.mockImplementation(() => new Promise<{ ok: boolean }>(() => {}));
        stubs.passkey.mockResolvedValue({ ok: false, cancelled: true });
        holdProbe();
        const screen = renderSignIn();

        // The button takes over BEFORE the probe answers: nothing has
        // been registered yet, so this stop is the latch itself.
        fireEvent.click(screen.getByRole('button', { name: /Sign in with a passkey/ }));
        releaseProbe();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(stubs.autofill).not.toHaveBeenCalled();
      });

      it('never starts the conditional request after the screen unmounts', async () => {
        stubs.autofillSupported = true;
        stubs.autofill.mockImplementation(() => new Promise<{ ok: boolean }>(() => {}));
        holdProbe();
        renderSignIn();
        cleanup();
        releaseProbe();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(stubs.autofill).not.toHaveBeenCalled();
      });
    });
  });
});

describe('an autofill failure the person did not cause', () => {
  it('stays silent when the field was never touched', async () => {
    stubs.autofillSupported = true;
    stubs.autofill.mockResolvedValue({ ok: false, cancelled: false, error: 'Unavailable.' });
    const screen = renderSignIn();
    await waitFor(() => expect(stubs.autofill).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a refusal then a success', () => {
  afterEach(() => sessionStorage.clear());

  it('drops the old error and focuses the inbox heading', async () => {
    stubs.signIn.mockImplementationOnce(() => {
      throw new Error('Too many attempts');
    });
    stubs.signIn.mockImplementationOnce(() => {
      window.history.pushState({}, '', '/auth?sent=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const screen = renderSignIn();
    const email = screen.getByLabelText('Email') as HTMLInputElement;
    fireEvent.input(email, { target: { value: 'ada@example.test' } });
    fireEvent.submit(email.form!);
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());

    fireEvent.submit(email.form!);
    const heading = await screen.findByRole('heading', { name: 'Check your inbox' });
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(heading).toHaveFocus());
  });
});

describe('the inbox panel', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it('names the address, and sends again once a minute has passed', async () => {
    vi.useFakeTimers();
    sessionStorage.setItem(
      'ob_signin_sent',
      JSON.stringify({ email: 'ada@example.test', next: '/b/roadmap-9' }),
    );
    at('/auth?sent=1');
    const screen = renderSignIn();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByText('ada@example.test')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send again in 60s' })).toBeDisabled();

    await vi.advanceTimersByTimeAsync(60_000);
    const resend = screen.getByRole('button', { name: 'Send again' }) as HTMLButtonElement;
    holdNextLinkRequest();
    fireEvent.submit(resend.form!);
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.queryByText(/Sent again/)).not.toBeInTheDocument();
    releaseLink();
    await vi.advanceTimersByTimeAsync(0);
    expect(stubs.signIn).toHaveBeenCalledTimes(1);
    expect(stubs.signIn.mock.calls[0]![0].get('email')).toBe('ada@example.test');
    expect(stubs.signIn.mock.calls[0]![0].get('next')).toBe('/b/roadmap-9');
    expect(screen.getByText(/Sent again/)).toBeInTheDocument();
  });

  it('does not claim a second send when it was refused', async () => {
    vi.useFakeTimers();
    sessionStorage.setItem('ob_signin_sent', JSON.stringify({ email: 'ada@example.test' }));
    stubs.signIn.mockRejectedValueOnce(new Error('Too many attempts'));
    at('/auth?sent=1');
    const screen = renderSignIn();
    await vi.advanceTimersByTimeAsync(60_000);
    const resend = screen.getByRole('button', { name: 'Send again' }) as HTMLButtonElement;
    fireEvent.submit(resend.form!);
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts');
    expect(screen.queryByText(/Sent again/)).not.toBeInTheDocument();
  });

  it('keeps the return path when starting over', async () => {
    sessionStorage.setItem(
      'ob_signin_sent',
      JSON.stringify({ email: 'ada@example.test', next: '/b/roadmap-9' }),
    );
    at('/auth?sent=1');
    const screen = renderSignIn();
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /different address/ })).toHaveAttribute(
        'href',
        '/auth?next=%2Fb%2Froadmap-9',
      ),
    );
  });
});
