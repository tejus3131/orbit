// You, at the bottom of the left pane, or in the top bar where there is no pane:
// status, theme, the account pages and
// signing out. Click-away and Escape close it.
import { revalidate, useAction, useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { Avatar } from './Avatar';
import { askFirst } from '../lib/confirm';
import { signOutQuestion } from '../lib/questions';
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
import { ACCOUNT_SECTIONS, accountPath } from '../lib/nav/addresses';
import { ACCOUNT_SECTION_LABELS } from './frame/account-sections';
import { StatusDialog } from './status/StatusDialog';
import { IconButton } from './ui/Button';
import { Icon } from './ui/Icon';
import type { IconName } from './ui/icon-paths';
import { FOCUS } from './ui/styles';

const QUICK_THEMES: { value: Theme; icon: IconName; label: string }[] = [
  { value: 'system', icon: 'monitor', label: 'System' },
  { value: 'light', icon: 'sun', label: 'Light' },
  { value: 'dark', icon: 'moon', label: 'Dark' },
];

const ITEM = `flex min-h-(--orb-control-md) w-full items-center gap-orb-2 rounded-orb-sm px-orb-2 text-left hover:bg-orb-bg-2 disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS}`;

export function UserMenu(props: {
  profile: () => MeProfile;
  /** In the top bar: the picture alone, and the menu below it. */
  inBar?: boolean;
}) {
  const [open, setOpen] = createSignal(false);
  const [passkeyBusy, setPasskeyBusy] = createSignal(false);
  // #273 — the browser's push endpoint, captured when the menu opens so
  // the sign-out can carry it to the server action. Empty when push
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

  const navigate = useNavigate();
  const endSession = useAction(signOut);
  // Offline the POST can never arrive (#254): the device signs out locally,
  // and a saved flag ends the server session once the network returns, before
  // any wrapped read uses it again.
  const signOutOffline = async () => {
    // #273 — the server row goes now, while the session can still name
    // it. Truly offline the call dies silently (the row then lingers
    // until the push service reports the endpoint dead); the browser's
    // own unsubscribe happens in signOutLocally. Never blocks.
    void removePushSubscription(pushEndpoint()).catch(() => {});
    await signOutLocally(props.profile().id, 'local', endServerSession);
    // Mirrors the online sign-out's redirect: home, now signed-out (the
    // pending flag keeps every wrapped read local, so no request goes
    // out; the reads answer with their signed-out stand-ins).
    navigate('/');
    revalidate();
  };
  const leave = async () => {
    if (connectivity() === 'offline') return signOutOffline();
    const form = new FormData();
    form.set('push_endpoint', pushEndpoint());
    // Cached data must not outlive the session on a shared device, and the
    // queued edits go too (ADR-0022: purged on an explicit sign-out, kept on a
    // mere expiry). #114: the broadcast is armed now and fires when the session
    // read confirms the end, so the other tabs flip without racing the cookies.
    cachePurge();
    outboxPurgeUser(props.profile().id);
    armSignOut(props.profile().id);
    // #273 — the server row goes inside the action, before the session ends.
    void releaseLocalPushSubscription();
    await endSession(form);
  };
  const askSignOut = async () => {
    // The menu closes under the question: focus comes back to its button.
    root?.querySelector<HTMLElement>('[data-you-menu]')?.focus();
    setOpen(false);
    const queued = await outboxDepth(props.profile().id);
    askFirst(signOutQuestion(leave, queued));
  };

  return (
    <div ref={root} class="relative">
      <button
        type="button"
        aria-haspopup="menu"
        data-you-menu
        aria-expanded={open() ? 'true' : 'false'}
        title={props.profile().display_name ?? props.profile().email}
        class={[ITEM, 'text-orb-md', { 'justify-center': !!props.inBar }]}
        onClick={() => {
          const next = !open();
          setOpen(next);
          // #273 — name the subscription while the menu opens: by the
          // time the user reaches Sign out, its call carries it.
          if (next) void currentPushEndpoint().then(setPushEndpoint);
        }}
      >
        <Avatar
          src={props.profile().avatar_url}
          name={props.profile().display_name}
          email={props.profile().email}
          size="sm"
        />
        <span class={props.inBar ? 'sr-only' : 'min-w-0 flex-1 truncate'}>
          {props.profile().display_name || props.profile().email}
        </span>
      </button>

      <Show when={open()}>
        <div
          role="menu"
          class={[
            'absolute z-50 w-56 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-1 text-orb-md text-orb-text shadow-orb-2',
            props.inBar ? 'top-full right-0 mt-2' : 'bottom-full left-0 mb-2',
          ]}
        >
          <a
            role="menuitem"
            href="/home/profile"
            class={[ITEM, 'gap-orb-3 py-orb-2']}
            onClick={() => setOpen(false)}
          >
            <Avatar
              src={props.profile().avatar_url}
              name={props.profile().display_name}
              email={props.profile().email}
              size="md"
            />
            <span class="min-w-0">
              <span class="block truncate font-medium">
                {props.profile().display_name || props.profile().email}
              </span>
              <span class="block truncate text-orb-sm text-orb-text-2">
                {props.profile().email}
              </span>
            </span>
          </a>

          <div class="my-orb-1 h-px bg-orb-line" />

          <button
            type="button"
            role="menuitem"
            class={ITEM}
            onClick={() => {
              // This item goes away with the menu; the dialog gives focus
              // back to whatever holds it now.
              root?.querySelector<HTMLElement>('[data-you-menu]')?.focus();
              setOpen(false);
              setStatusOpen(true);
            }}
          >
            <span>{myStatus()?.emoji ?? <Icon name="chat-circle" />}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate">{myStatus()?.label ?? 'Set a status'}</span>
              <Show when={dndActive()}>
                <span class="block truncate text-orb-sm text-orb-text-2">Do not disturb</span>
              </Show>
            </span>
          </button>

          <div class="my-orb-1 h-px bg-orb-line" />

          <div class="flex items-center justify-between gap-orb-1 pl-orb-2">
            <span class="text-orb-text-2">Theme</span>
            <span class="flex gap-1">
              <For each={QUICK_THEMES}>
                {(theme) => (
                  <IconButton
                    icon={theme.icon}
                    title={theme.label}
                    label={`${theme.label} theme`}
                    aria-pressed={
                      themeChoice(props.profile().theme) === theme.value ? 'true' : 'false'
                    }
                    onClick={() => void chooseTheme(theme.value).catch(() => undefined)}
                  />
                )}
              </For>
            </span>
          </div>

          <For each={ACCOUNT_SECTIONS}>
            {(section) => (
              <a
                role="menuitem"
                href={accountPath(section)}
                class={ITEM}
                onClick={() => setOpen(false)}
              >
                <Icon name={ACCOUNT_SECTION_LABELS[section].icon} />
                {ACCOUNT_SECTION_LABELS[section].label}
              </a>
            )}
          </For>

          <Show when={!props.profile().has_passkey}>
            <button
              type="button"
              role="menuitem"
              disabled={passkeyBusy()}
              aria-busy={passkeyBusy() ? 'true' : undefined}
              class={ITEM}
              onClick={() => void addPass()}
            >
              <Icon name="key" />
              {passkeyBusy() ? 'Waiting for your device…' : 'Add a passkey'}
            </button>
          </Show>

          <button type="button" role="menuitem" class={ITEM} onClick={() => void askSignOut()}>
            Sign out…
          </button>
        </div>
      </Show>
      <Show when={statusOpen()}>
        <StatusDialog onClose={() => setStatusOpen(false)} />
      </Show>
    </div>
  );
}
