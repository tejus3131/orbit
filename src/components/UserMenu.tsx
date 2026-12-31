// The signed-in nav menu: avatar (or initial) → profile link, theme control,
// sign out. Click-away and Escape close it.
import { revalidate, useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { Avatar } from './Avatar';
import type { MeProfile } from '../lib/auth';
import { endServerSession, signOut } from '../lib/auth';
import { cachePurge } from '../lib/cache';
import { outboxDepth, outboxPurgeUser } from '../lib/outbox-store';
import { connectivity } from '../lib/offline-state';
import { signOutLocally } from '../lib/offline-identity';
import { currentPushEndpoint, releaseLocalPushSubscription } from '../lib/push-release';
import { removePushSubscription } from '../lib/push';
import { armSignOut } from '../lib/session-events';
import { addPasskey } from '../lib/passkey';
import { showToast } from '../lib/toasts';
import type { Theme } from '../lib/theme';
import { chooseTheme, themeChoice } from '../lib/theme-choice';
import { dndActive, myStatus, refreshMyStatus } from '../lib/status';
import { StatusDialog } from './status/StatusDialog';
import { Icon } from './ui/Icon';
import type { IconName } from './ui/icon-paths';

const QUICK_THEMES: { value: Theme; icon: IconName; label: string }[] = [
  { value: 'system', icon: 'monitor', label: 'System' },
  { value: 'light', icon: 'sun', label: 'Light' },
  { value: 'dark', icon: 'moon', label: 'Dark' },
];

export function UserMenu(props: {
  profile: () => MeProfile;
  /** At the bottom of the left pane the menu opens upward. */
  up?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const [passkeyBusy, setPasskeyBusy] = createSignal(false);
  // #273 — the browser's push endpoint, captured when the menu opens so
  // the sign-out form can carry it to the server action. Empty when push
  // isn't set up (the removal then no-ops).
  const [pushEndpoint, setPushEndpoint] = createSignal('');
  let root: HTMLDivElement | undefined;

  const [statusOpen, setStatusOpen] = createSignal(false);

  onSettled(() => {
    void refreshMyStatus();
  });
  // The database puts a waiting status on within a minute of its time; look
  // again then. Long waits look in between: timers don't reach far.
  createEffect(
    () => myStatus()?.scheduled,
    (waiting) => {
      if (!waiting) return;
      const wait = Math.max(0, Date.parse(waiting.startsAt) - Date.now()) + 65_000;
      const timer = setTimeout(() => void refreshMyStatus(), Math.min(wait, 12 * 3_600_000));
      return () => clearTimeout(timer);
    },
  );

  onSettled(() => {
    // Document-level click-away: active for the page's life, cheap to no-op.
    const onPointerDown = (event: MouseEvent) => {
      if (open() && root && !root.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open()) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  });

  const addPass = async () => {
    setPasskeyBusy(true);
    const result = await addPasskey();
    setPasskeyBusy(false);
    if (result.ok) {
      revalidate('me');
      showToast({ message: 'Passkey added' });
    } else if (!result.cancelled) {
      showToast({ message: result.error ?? 'Could not add the passkey', tone: 'danger' });
    }
  };

  // #254 — the offline sign-out: the POST can never reach the server, so
  // the device signs out locally and a persisted pending flag ends the
  // server session the moment the network returns (before any wrapped
  // read uses it again). Queued edits die with the sign-out
  // (ADR-0022) — offline they never reached the server, so the loss is
  // said out loud first.
  const signOutOffline = async () => {
    const queued = await outboxDepth(props.profile().id);
    if (
      queued > 0 &&
      !confirm(`${queued} change${queued === 1 ? '' : 's'} will be lost: sign out anyway?`)
    ) {
      return;
    }
    // #273 — the server row goes now, while the session can still name
    // it. Truly offline the call dies silently (the row then lingers
    // until the push service reports the endpoint dead); the browser's
    // own unsubscribe happens in signOutLocally. Never blocks.
    void removePushSubscription(pushEndpoint()).catch(() => {});
    await signOutLocally(props.profile().id, 'local', endServerSession);
    setOpen(false);
    // Mirrors the online sign-out's redirect: home, now signed-out (the
    // pending flag keeps every wrapped read local, so no request goes
    // out; the reads answer with their signed-out stand-ins).
    navigate('/');
    revalidate();
  };
  const navigate = useNavigate();

  return (
    <div ref={root} class="relative">
      <button
        type="button"
        aria-haspopup="menu"
        data-you-menu
        aria-expanded={open() ? 'true' : 'false'}
        title={props.profile().display_name ?? props.profile().email}
        class="rounded-full transition hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent"
        onClick={() => {
          const next = !open();
          setOpen(next);
          // #273 — name the subscription while the menu opens: by the
          // time the user reaches Sign out, the form field carries it.
          if (next) void currentPushEndpoint().then(setPushEndpoint);
        }}
      >
        <Avatar
          src={props.profile().avatar_url}
          name={props.profile().display_name}
          email={props.profile().email}
          size="sm"
        />
      </button>

      <Show when={open()}>
        <div
          role="menu"
          class={`absolute z-50 w-56 ${props.up ? 'bottom-full left-0 mb-2' : 'right-0 top-full mt-2'} rounded-2xl border border-neutral-200 bg-white p-2 shadow-xl dark:border-neutral-800 dark:bg-neutral-900`}
        >
          <a
            role="menuitem"
            href="/home/profile"
            class="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={() => setOpen(false)}
          >
            <Avatar
              src={props.profile().avatar_url}
              name={props.profile().display_name}
              email={props.profile().email}
              size="md"
            />
            <span class="min-w-0">
              <span class="block truncate text-sm font-semibold">
                {props.profile().display_name || props.profile().email}
              </span>
              <span class="block truncate text-xs text-neutral-400">{props.profile().email}</span>
            </span>
          </a>

          <div class="my-1 h-px bg-neutral-200 dark:bg-neutral-800" />

          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={() => {
              // This item goes away with the menu; the dialog gives focus
              // back to whatever holds it now.
              root?.querySelector<HTMLElement>('[data-you-menu]')?.focus();
              setOpen(false);
              setStatusOpen(true);
            }}
          >
            <span class="text-sm">{myStatus()?.emoji ?? <Icon name="chat-circle" />}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-xs font-medium">
                {myStatus()?.label ?? 'Set a status'}
              </span>
              <Show when={dndActive()}>
                <span class="block truncate text-xs text-neutral-500 dark:text-neutral-400">
                  Do not disturb
                </span>
              </Show>
            </span>
          </button>

          <div class="my-1 h-px bg-neutral-200 dark:bg-neutral-800" />

          <div class="flex items-center justify-between gap-1 px-2 py-1.5">
            <span class="text-xs font-medium text-neutral-400">Theme</span>
            <span class="flex gap-1">
              <For each={QUICK_THEMES}>
                {(theme) => (
                  <button
                    type="button"
                    title={theme.label}
                    aria-label={`${theme.label} theme`}
                    class={[
                      'rounded-lg px-1.5 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800',
                      {
                        'bg-neutral-100 opacity-100 dark:bg-neutral-800':
                          themeChoice(props.profile().theme) === theme.value,
                        'opacity-50': themeChoice(props.profile().theme) !== theme.value,
                      },
                    ]}
                    aria-pressed={
                      themeChoice(props.profile().theme) === theme.value ? 'true' : 'false'
                    }
                    onClick={() => void chooseTheme(theme.value).catch(() => undefined)}
                  >
                    <Icon name={theme.icon} />
                  </button>
                )}
              </For>
            </span>
          </div>

          <a
            role="menuitem"
            href="/home/profile"
            class="block rounded-xl px-2 py-2 text-sm font-medium hover:bg-neutral-100 dark:hover:bg-neutral-800"
            onClick={() => setOpen(false)}
          >
            Profile &amp; settings
          </a>

          <Show when={!props.profile().has_passkey}>
            <button
              type="button"
              role="menuitem"
              disabled={passkeyBusy()}
              aria-busy={passkeyBusy() ? 'true' : undefined}
              class="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm font-medium text-orb-accent-text hover:bg-orb-bg-2 disabled:opacity-60"
              onClick={() => void addPass()}
            >
              <Icon name="key" />
              {passkeyBusy() ? 'Waiting for your device…' : 'Add a passkey'}
            </button>
          </Show>

          <form
            action={signOut}
            method="post"
            onSubmit={(event) => {
              // Offline (#254): the form action cannot complete — sign the
              // device out locally instead (the pending flag ends the
              // server session once the network returns).
              if (connectivity() === 'offline') {
                event.preventDefault();
                event.stopPropagation();
                void signOutOffline();
                return;
              }
              // Cached data must not outlive the session on a shared
              // device — clear it as the sign-out posts. The queued edits
              // go too (ADR-0022: purged on explicit sign-out, kept on a
              // mere session expiry). #114: arm the sign-out's broadcast
              // now — it fires when the session read confirms the end,
              // so sibling tabs purge and flip at once without racing
              // the still-live cookies.
              cachePurge();
              outboxPurgeUser(props.profile().id);
              armSignOut(props.profile().id);
              // #273 — the browser stops holding the subscription as the
              // POST goes; the server row goes inside the action itself,
              // ordered before the session ends. Best-effort both ways.
              void releaseLocalPushSubscription();
            }}
          >
            <input type="hidden" name="push_endpoint" value={pushEndpoint()} />
            <button
              type="submit"
              role="menuitem"
              class="w-full rounded-xl px-2 py-2 text-left text-sm font-medium text-neutral-500 hover:bg-neutral-100 hover:text-red-500 dark:text-neutral-400 dark:hover:bg-neutral-800"
            >
              Sign out
            </button>
          </form>
        </div>
      </Show>
      <Show when={statusOpen()}>
        <StatusDialog onClose={() => setStatusOpen(false)} />
      </Show>
    </div>
  );
}
