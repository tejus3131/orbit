// The branded status pages (card #119): one component, eight variants —
// 401 sign-in, 403 no-access, 404 not-found, 410 gone, 429 rate-limited,
// 500 server error, 503 maintenance, offline. Each is the same shape:
// a code label, a plain-language title, one sentence of explanation, ONE
// primary action, a secondary link, and an error ID slot. Copy and
// actions come from the variant preset; props override any piece, so a
// wiring site can specialise (e.g. 410 for a resolved card) without a
// second component.
//
// Deliberately router-free: no useLocation/useNavigate — every href is a
// prop, so the component renders identically in tests, the playground
// and a static context. The catalogue bridge (statusVariantForCause,
// src/lib/errors/status-variant.ts) picks the variant from a thrown
// code; VARIANT_HTTP_STATUS gives the SSR status each variant carries.
//
// Per-panel <Errored> boundaries are card #118's; this file only ships
// the pages those boundaries (and routes) will show.
import { Title } from '@solidjs/meta';
import { Show, createEffect, createSignal, onSettled } from 'solid-js';

import { brand } from '../lib/brand';
import type { StatusVariant } from '../lib/errors/status-variant';
import { Button } from './ui/Button';
import { PageMark } from './ui/Feedback';
import type { OrbitMarkState } from './ui/OrbitMark';

/** One next step: href renders a link (primary renders it as the button),
 *  onClick renders a real button. */
export type StatusAction = {
  label: string;
  href?: string;
  onClick?: () => void;
};

export type StatusPageProps = {
  variant: StatusVariant;
  /** Overrides for the preset copy — used by wiring sites that know more
   *  than the generic variant does (410 for a resolved card, a specific
   *  403 board name). */
  title?: string;
  message?: string;
  /** The ONE primary action. Defaults per variant; omit to show none
   *  (503 maintenance has honestly nothing to offer but waiting). */
  primary?: StatusAction;
  /** The secondary link (always rendered as a plain link). */
  secondary?: StatusAction;
  /** The error ID slot — a support/debug handle, rendered small in mono.
   *  Empty by default: fabricated IDs without server correlation would
   *  be noise (server correlation is #118's boundaries' job). */
  errorId?: string | null;
  /** #118's route boundary: render a "Copy error ID" button beside the
   *  error ID (the support flow — the person pastes the handle, and it
   *  matches the boundary's $exception event). Client-only affordance:
   *  the button hides where the clipboard API is missing. */
  copyErrorId?: boolean;
  /** 403 only: renders "Request access" as the primary action. The
   *  component owns the button's states around the call (pending while
   *  in flight, sent once it lands, retryable on error) — the wiring
   *  site passes the server action and never learns more than the
   *  button shows: the self-request op is deliberately non-committal
   *  (0109), so "sent" is the honest ceiling of what it can say. */
  onRequestAccess?: () => void | Promise<void>;
  /** 429 only: seconds until the retry button unlocks (the countdown). */
  retryAfterSeconds?: number;
};

const RELOAD: () => void = () => window.location.reload();

/** The variant presets: code label, title, explanation, default actions.
 *  Every string is copy a person can act on — no stack traces, no
 *  "oops", no blame. The retry actions reload the page: on a 500 or an
 *  offline blip that is the cheapest honest retry, and wiring sites can
 *  pass a smarter onClick (an <Errored> reset, a re-fetch). */
const PRESETS: Record<
  StatusVariant,
  {
    code: string;
    title: string;
    message: string;
    primary?: StatusAction;
    secondary?: StatusAction;
  }
> = {
  '401': {
    code: '401',
    title: 'Sign in to continue',
    message: `This page needs your ${brand.name} session. Sign in and you'll land right back here.`,
    primary: { label: 'Sign in', href: '/auth' },
  },
  '403': {
    code: '403',
    title: "You don't have access to this board",
    message:
      'A workspace admin has to grant you view or write access first. This page updates on its own the moment you\u2019re added.',
    primary: { label: 'Back to Home', href: '/home' },
  },
  '404': {
    code: '404',
    title: 'Page not found',
    message: `That address doesn't match anything in ${brand.name}. The page may have moved, or the link may be stale.`,
    primary: { label: 'Back to Home', href: '/home' },
    secondary: { label: 'Search', href: '/search' },
  },
  '410': {
    code: '410',
    title: 'This board was removed',
    message:
      'The board this page pointed at was deleted by its workspace. There is nothing to reopen.',
    primary: { label: 'Back to Home', href: '/home' },
  },
  '429': {
    code: '429',
    title: 'Slow down for a moment',
    message:
      'Too many requests came from this session in a short time. Wait out the timer, then try again \u2014 nothing was lost.',
    primary: { label: 'Try again', onClick: RELOAD },
    secondary: { label: 'Back to Home', href: '/home' },
  },
  '500': {
    code: '500',
    title: 'Something broke on our side',
    message: `An unexpected error stopped this page. Your boards and edits are safe \u2014 trying again usually gets you back.`,
    primary: { label: 'Retry', onClick: RELOAD },
    secondary: { label: 'Back to Home', href: '/home' },
  },
  '503': {
    code: '503',
    title: 'Down for maintenance',
    message: `${brand.name} is briefly offline for planned maintenance. This page will be back shortly \u2014 no action needed.`,
  },
  offline: {
    code: 'Offline',
    title: "You're offline",
    message:
      'This page needs the network. Boards you\u2019ve already opened stay readable until you\u2019re back online.',
    primary: { label: 'Try again', onClick: RELOAD },
  },
};

/** Each reason looks different: only a breakdown is broken. */
const MARKS: Record<StatusVariant, OrbitMarkState> = {
  '401': 'locked',
  '403': 'locked',
  '404': 'missing',
  '410': 'missing',
  '429': 'waiting',
  '500': 'issue',
  '503': 'waiting',
  offline: 'offline',
};

/** The primary action rendered as a link, wearing the Button primitive's
 *  primary classes (the same --orb-* token mapping — kept in step with
 *  components/ui/Button.tsx; a link cannot be a <button>). */
function PrimaryLink(props: { href: string; label: string }) {
  return (
    <a
      href={props.href}
      class="inline-flex items-center justify-center gap-orb-1 rounded-orb-sm bg-orb-accent px-orb-3 py-orb-1 text-orb-md font-medium text-orb-on-accent transition-colors duration-orb-1 ease-orb-out hover:bg-orb-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent-strong"
    >
      {props.label}
    </a>
  );
}

/** The 429's primary action: a retry button that stays disabled while the
 *  countdown runs, then unlocks ("Retry in 12s" → "Try again"). */
function RetryAction(props: { seconds?: number; onClick?: () => void }) {
  const [remaining, setRemaining] = createSignal(0);
  let timer: ReturnType<typeof setInterval> | undefined;
  onSettled(() => {
    const total = props.seconds ?? 30;
    if (total <= 0) return;
    setRemaining(total);
    timer = setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(timer);
  });
  // Two-function effect (compute tracks, apply side-effects): stop the
  // ticker once the countdown lands on zero.
  createEffect(
    () => remaining(),
    (value) => {
      if (value === 0 && timer) {
        clearInterval(timer);
        timer = undefined;
      }
    },
  );
  return (
    <Button disabled={remaining() > 0} onClick={() => props.onClick?.()}>
      {remaining() > 0 ? `Retry in ${remaining()}s` : 'Try again'}
    </Button>
  );
}

/** The 403's primary action: the self-request button and its states —
 * idle, pending (disabled while the call is in flight), sent (done,
 * disabled), error (retryable). The op replies identically whether the
 * request was recorded, the board is gone or the caller has nothing to
 * do with it (0109's neutrality), so success is reported as "sent" and
 * nothing more; a rejection just re-arms the button. */
function RequestAccessAction(props: { onClick: () => void | Promise<void> }) {
  const [state, setState] = createSignal<'idle' | 'pending' | 'sent' | 'error'>('idle');
  const labels = {
    idle: 'Request access',
    pending: 'Requesting…',
    sent: 'Request sent',
    error: "Couldn't send — try again",
  } as const;
  return (
    <Button
      busy={state() === 'pending'}
      disabled={state() === 'sent'}
      onClick={() => {
        if (state() === 'pending' || state() === 'sent') return;
        setState('pending');
        void Promise.resolve(props.onClick()).then(
          () => setState('sent'),
          () => setState('error'),
        );
      }}
    >
      {labels[state()]}
    </Button>
  );
}

/** The secondary action: href renders a link, onClick a quiet button
 *  (#118's "Go back" is a history step, not a page). */
function SecondaryAction(props: { action: StatusAction }) {
  return (
    <Show
      when={props.action.href}
      fallback={
        props.action.onClick ? (
          <button
            type="button"
            class="text-orb-md font-medium text-orb-text-2 hover:text-orb-text hover:underline"
            onClick={() => props.action.onClick?.()}
          >
            {props.action.label}
          </button>
        ) : null
      }
    >
      {(href) => (
        <a
          href={href()}
          class="text-orb-md font-medium text-orb-text-2 hover:text-orb-text hover:underline"
        >
          {props.action.label}
        </a>
      )}
    </Show>
  );
}

/** The copy-error-ID affordance (route boundary): writes the handle to
 *  the clipboard and swaps to a quiet confirmation. */
function CopyErrorId(props: { errorId: string }) {
  const [copied, setCopied] = createSignal(false);
  const [able, setAble] = createSignal(false);
  onSettled(() => {
    // A missing clipboard (older browsers, insecure contexts) hides the
    // button instead of rendering a dead control.
    setAble(typeof navigator !== 'undefined' && !!navigator.clipboard);
  });
  return (
    <Show when={able()}>
      <button
        type="button"
        class="font-mono text-orb-xs text-orb-text-3 underline hover:text-orb-text-2"
        onClick={() => {
          void navigator.clipboard?.writeText(props.errorId).then(() => setCopied(true));
        }}
      >
        {copied() ? 'Copied' : 'Copy error ID'}
      </button>
    </Show>
  );
}

export function StatusPage(props: StatusPageProps) {
  // The preset is read per render site (a static prop per mount), so the
  // plain reads below never go stale.
  const preset = () => PRESETS[props.variant] ?? PRESETS['404'];
  const title = () => props.title ?? preset().title;
  const message = () => props.message ?? preset().message;
  // 403's "Request access" replaces the primary when the caller can wire
  // it; the preset's back-link demotes to the secondary slot.
  const primary = () => {
    if (props.variant === '403' && props.onRequestAccess) {
      return { label: 'Request access', onClick: props.onRequestAccess };
    }
    return props.primary ?? preset().primary;
  };
  const secondary = () => {
    if (props.variant === '403' && props.onRequestAccess && !props.secondary) {
      return preset().primary;
    }
    return props.secondary ?? preset().secondary;
  };
  return (
    <main class="flex min-h-[calc(100dvh-3.5rem-1px)] flex-col items-center justify-center gap-orb-2 px-4 py-8 text-center">
      <Title>
        {title()} - {brand.name}
      </Title>
      <PageMark state={MARKS[props.variant] ?? 'missing'} size={88} />
      <p
        aria-hidden="true"
        class="text-orb-xs font-semibold uppercase tracking-wider text-orb-text-3"
      >
        {preset().code}
      </p>
      <h1 class="text-lg font-semibold tracking-tight text-orb-text">{title()}</h1>
      <Show when={message()}>
        <p class="max-w-sm text-orb-md text-orb-text-2">{message()}</p>
      </Show>
      <div class="mt-orb-2 flex flex-wrap items-center justify-center gap-orb-3">
        <Show when={primary()}>
          {(action) => (
            <Show
              when={action().href}
              fallback={
                // 429 always retries through the countdown button; 403's
                // request action owns its own states; other click
                // actions are immediate (the preset carries the reload
                // default, wiring sites may pass a smarter one).
                <Show
                  when={props.variant === '429'}
                  fallback={
                    <Show
                      when={props.variant === '403' && props.onRequestAccess}
                      fallback={
                        <Button onClick={() => action().onClick?.()}>{action().label}</Button>
                      }
                    >
                      {(request) => <RequestAccessAction onClick={request()} />}
                    </Show>
                  }
                >
                  <RetryAction
                    seconds={props.retryAfterSeconds}
                    onClick={() => (action().onClick ?? RELOAD)()}
                  />
                </Show>
              }
            >
              {(href) => <PrimaryLink href={href()} label={action().label} />}
            </Show>
          )}
        </Show>
        <Show when={secondary()}>{(action) => <SecondaryAction action={action()} />}</Show>
      </div>
      <Show when={props.errorId}>
        {(id) => (
          <p class="mt-orb-3 font-mono text-orb-xs text-orb-text-3">
            Error ID: {id()}
            <Show when={props.copyErrorId}>
              <span> · </span>
              <CopyErrorId errorId={id()} />
            </Show>
          </p>
        )}
      </Show>
    </main>
  );
}
