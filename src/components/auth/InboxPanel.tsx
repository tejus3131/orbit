// Sign-in's "check your inbox" state (journeys: Arriving B1) and what it
// remembers: the address it was sent to, for this tab only.
import { Show, createSignal, onSettled } from 'solid-js';

import { Button } from '../ui/Button';
import type { signIn } from '../../lib/auth';
import { AUTH } from '../../lib/nav/addresses';
import { signInHref } from '../../lib/next-path';

/** What was typed, so the inbox panel can name the address and resend.
 *  sessionStorage, not the URL: an address never belongs in history. */
const SENT_TO = 'ob_signin_sent';
/** Hosted Auth sends one link a minute per address. */
const RESEND_AFTER_S = 60;

type SentTo = { email: string; next: string | null };

export function readSentTo(): SentTo | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SENT_TO) ?? 'null') as SentTo | null;
    return typeof value?.email === 'string' ? value : null;
  } catch {
    return null;
  }
}

export function writeSentTo(value: SentTo): void {
  try {
    sessionStorage.setItem(SENT_TO, JSON.stringify(value));
  } catch {
    // Storage blocked: the panel just can't name the address.
  }
}

export function Alert(props: { text: string }) {
  return (
    <p role="alert" class="rounded-orb-sm bg-orb-danger-tint px-orb-3 py-orb-2 text-orb-md">
      {props.text}
    </p>
  );
}

/** "Check your inbox": which address, send again, or start over. */
export function InboxPanel(props: {
  action: typeof signIn;
  error: string | null;
  offline: boolean;
}) {
  const [sentTo, setSentTo] = createSignal<SentTo | null>(null);
  const [wait, setWait] = createSignal(RESEND_AFTER_S);
  const [resent, setResent] = createSignal(false);

  onSettled(() => {
    setSentTo(readSentTo());
    const timer = setInterval(() => setWait((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearInterval(timer);
  });

  const startOver = () => {
    const next = sentTo()?.next;
    return next ? signInHref(next) : AUTH;
  };

  return (
    <div class="mt-orb-3 flex flex-col gap-orb-3 text-orb-md">
      <div>
        <p class="text-orb-lg font-semibold">Check your inbox</p>
        <p class="mt-orb-1 text-orb-text-2">
          We sent a sign-in link
          <Show when={sentTo()}>
            {(to) => (
              <>
                {' '}
                to <strong class="font-medium break-all text-orb-text">{to().email}</strong>
              </>
            )}
          </Show>
          . Open it in this browser within an hour.
        </p>
      </div>

      <Show when={props.error}>{(error) => <Alert text={error()} />}</Show>
      <p role="status" class="text-orb-text-2 empty:hidden">
        {resent() && !props.error ? 'Sent again. Only the newest link works.' : ''}
      </p>

      <Show when={sentTo()}>
        {(to) => (
          <form
            action={props.action}
            method="post"
            class="flex flex-col aria-busy:pointer-events-none aria-busy:opacity-70"
            onSubmit={() => {
              setResent(true);
              setWait(RESEND_AFTER_S);
            }}
          >
            <input type="hidden" name="email" value={to().email} />
            <Show when={to().next}>
              {(next) => <input type="hidden" name="next" value={next()} />}
            </Show>
            <Button
              type="submit"
              variant="secondary"
              size="lg"
              disabled={wait() > 0 || props.offline}
            >
              {wait() > 0 ? `Send again in ${wait()}s` : 'Send again'}
            </Button>
          </form>
        )}
      </Show>

      <Show when={wait() === 0}>
        <p class="text-orb-text-2">
          Nothing yet? Check spam, or sign in another way with the link below.
        </p>
      </Show>
      <a href={startOver()} class="self-start underline">
        Use a different address or method
      </a>
    </div>
  );
}
