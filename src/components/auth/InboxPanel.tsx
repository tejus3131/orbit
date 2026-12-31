// Sign-in's "check your inbox" state (journeys: Arriving B1).
import { Show, createSignal, onSettled } from 'solid-js';

import { Button } from '../ui/Button';
import { PageMark } from '../ui/Feedback';
import type { signIn } from '../../lib/auth';
import { AUTH } from '../../lib/nav/addresses';
import { signInHref } from '../../lib/next-path';
import { readSentTo, type SentTo } from '../../lib/signin-sent';

/** Hosted Auth sends one link a minute per address. */
const RESEND_AFTER_S = 60;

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
  /** A new request is going out: the last refusal is stale. */
  onSend: () => void;
}) {
  const [sentTo, setSentTo] = createSignal<SentTo | null>(null);
  const [wait, setWait] = createSignal(RESEND_AFTER_S);
  const [resent, setResent] = createSignal(false);

  // The form this replaced held focus: move it here so the change is read out.
  let heading: HTMLHeadingElement | undefined;

  // A success leaves no submission record: the settle hook is the only word of it.
  props.action.onSettled((submission) => setResent(!submission.error));

  onSettled(() => {
    heading?.focus();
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
        <PageMark state="success" size={56} />
        <h2 ref={heading} tabindex="-1" class="mt-orb-2 text-orb-lg font-semibold outline-none">
          Check your inbox
        </h2>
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
      <p role="status" class={['text-orb-text-2 empty:hidden', { 'orb-done': resent() }]}>
        {resent() ? 'Sent again. Only the newest link works.' : ''}
      </p>

      <Show when={sentTo()}>
        {(to) => (
          <form
            action={props.action}
            method="post"
            class="flex flex-col aria-busy:pointer-events-none aria-busy:opacity-70"
            onSubmit={() => {
              props.onSend();
              setResent(false);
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
