// The notification feed: the live inbox that follows the user around.
// Fresh rows become toasts (with a chime) on whatever screen they're on;
// clicking navigates to the row's target and marks it read. When the tab
// is hidden or closed the server's push says it; only a browser without push
// gets a notification from the page itself. Access requests carry Grant/Deny actions right on the
// toast. The dashboard's Updates strip and /notifications read the same
// shared live query.
import { For, Show, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';

import { markNotificationSeen, type NotificationRow } from '../lib/notifications';
import { isQuietRow, isTalkRow, hrefToPath, notificationHref } from '../lib/notification-place';
import { inboxRows } from '../lib/inbox-rows';
import { isRowSeen, readNotification } from '../lib/inbox-seen';
import { isScopeOpen } from '../lib/open-scopes';
import { resolveAccessRequest } from '../lib/access';
import { getMe } from '../lib/auth';
import { captureNotificationClicked, track } from '../lib/telemetry';
import { warmNotificationTarget } from '../lib/prefetch';
import { armNotifCardJourney } from '../lib/notif-journey';
import { dndActive, insideWorkHours, refreshMyStatus } from '../lib/status';
import { art } from '../lib/brand';
import { cancellable, type CancellableStream } from '../lib/cache';
import { PanelBoundary } from './PanelBoundary';
import { Avatar } from './ui/Avatar';
import { Button, IconButton } from './ui/Button';
import { FOCUS } from './ui/styles';

/** A short Slack-style chime via WebAudio (no assets, no network). */
function chime(): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
    setTimeout(() => void ctx.close().catch(() => {}), 700);
  } catch {
    // sound is a nice-to-have; silence is fine
  }
}

/** What each toast says. The words are fetched with the first notification, so
 *  that a page does not carry them; without them the row's own text stands in. */
async function wordsFor(
  rows: NotificationRow[],
  meId: string | null,
): Promise<{ text: string; detail: string }[]> {
  const words = await import('../lib/notification-text').catch(() => null);
  return rows.map((row) => {
    const line = words?.notificationLine(row, meId);
    return {
      text: line?.text ?? 'Something new for you',
      // What was said, so you can tell if it can wait.
      detail: line?.detail || [row.card_title, row.board_name].filter(Boolean).join(' · '),
    };
  });
}

/** This browser gets a push for everything that is new, so the page behind
 *  another one need not say it a second time. */
async function pushComesHere(): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    return Boolean(await registration?.pushManager?.getSubscription());
  } catch {
    return false;
  }
}

/** Hidden tab, no push: raise a service-worker notification (OS level, with the
 *  click-through the worker owns). Falls back to the page API when no
 *  worker is registered (dev without one, ancient browsers). */
async function systemNotification(
  row: NotificationRow,
  { text, detail }: { text: string; detail: string },
): Promise<void> {
  const options: NotificationOptions & { data?: { url: string } } = {
    body: detail,
    tag: row.channel_id ?? row.card_id ?? row.board_id ?? row.id,
    icon: art('/icons/icon-192.png'),
    badge: art('/icons/icon-192.png'),
    data: { url: notificationHref(row) },
  };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(text, options);
      return;
    }
  } catch {
    // fall through to the page API
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const note = new Notification(text, options);
      note.onclick = () => {
        window.focus();
        note.close();
      };
    }
  } catch {
    // best effort
  }
}

const inFront = () => document.visibilityState === 'visible';

type Toast = NotificationRow & { key: string; text: string; detail: string; busy?: boolean };

/** The toast stack — mounted once at the app level. */
export function NotificationFeed() {
  const navigate = useNavigate();
  const me = createMemo(() => getMe());
  // Card #293: the toast feed's source lives in the dynamically-imported
  // notifications-rt module, beside the bell (the shared fork): the
  // personal topic, the only path since #296.

  const [toasts, setToasts] = createSignal<Toast[]>([]);
  let bootstrapped = false;
  let seen = new Set<string>();
  // #241 — the shell owns this subscription while it is signed in
  // (sign-out unmounts the feed): the cancel releases the inbox wire
  // with the chrome — a raw for-await would park on the quiet channel
  // forever, holding the socket to tab close.
  let owned: CancellableStream<NotificationRow[]> | null = null;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    owned?.cancel();
  });

  const dismiss = (key: string) =>
    setToasts((current) => current.filter((toast) => toast.key !== key));

  /** Click a toast: mark the row read and go where it points. */
  const open = (toast: Toast) => {
    // The notification_clicked behavior event — kind plus the wait since
    // the row was minted (the toast's own copy carries the same shape).
    captureNotificationClicked({ kind: toast.kind, createdAt: toast.created_at });
    void markNotificationSeen(toast.id).catch(() => {});
    // The budgeted journey (card #139): a card row's click→open is one
    // perf mark — the arrival already warmed the target on idle.
    if (toast.card_id) armNotifCardJourney(toast.card_id);
    navigate(hrefToPath(notificationHref(toast)));
    dismiss(toast.key);
  };

  /** An admin's quick action on an access request toast. */
  const resolve = async (toast: Toast, grant: boolean) => {
    setToasts((current) =>
      current.map((row) => (row.key === toast.key ? { ...row, busy: true } : row)),
    );
    try {
      await resolveAccessRequest({
        boardId: toast.board_id ?? '',
        userId: toast.subject_id ?? '',
        grant,
      });
    } catch {
      // the request is still on /notifications if this failed
    }
    dismiss(toast.key);
  };

  onSettled(() => {
    if (!me()?.id) return;
    // The status gates (DND / work hours) read this device's cache.
    void refreshMyStatus();
    // The service worker focused this tab for a notification click —
    // take the route it's carrying.
    let cleanup: (() => void) | undefined;
    if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
      const onMessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; url?: string };
        // Pushes sent before the app moved point at `/`.
        if (data?.type === 'orbit-navigate' && data.url) {
          track('push_opened', {});
          navigate(data.url === '/' ? '/home' : hrefToPath(data.url));
          // The worker opens the address itself when nobody answers.
          event.ports[0]?.postMessage('gone');
        }
      };
      navigator.serviceWorker.addEventListener('message', onMessage);
      // onCleanup is forbidden inside onSettled — the return value is the
      // cleanup (Solid 2's discipline; a throw here killed hydration).
      cleanup = () => navigator.serviceWorker?.removeEventListener('message', onMessage);
    }
    // Back in front of a conversation that went on meanwhile: it is being read.
    const onReturn = () => {
      if (!inFront()) return;
      for (const row of inboxRows())
        if (isTalkRow(row) && !isRowSeen(row) && isScopeOpen(row)) readNotification(row.id);
    };
    document.addEventListener('visibilitychange', onReturn);
    void (async () => {
      try {
        // The adopt point (#241): the shell may unmount (sign-out) while
        // the query resolves — nothing will ever pull that iterable. The
        // source lives in the dynamically-imported module — the shell's
        // budget does not carry it.
        const stream = cancellable(
          await import('../lib/notifications-rt').then((m) =>
            m.inboxSource(() => me()?.id ?? null),
          ),
        );
        if (disposed) {
          stream.cancel();
          return;
        }
        owned = stream;
        for await (const rows of stream) {
          // The stream's first yield is history, not news — seed silently.
          if (!bootstrapped) {
            bootstrapped = true;
            seen = new Set(rows.map((row) => row.id));
            continue;
          }
          const fresh = rows.filter((row) => !seen.has(row.id) && !isQuietRow(row));
          if (fresh.length === 0) continue;
          for (const row of fresh) seen.add(row.id);
          // Prefetch by journey (docs/architecture/performance.md, layer 3): every
          // fresh row warms its target before the click — board first,
          // then chat and the card's pages. Runs whether or not the row
          // toasts (DND/work-hours quiet the bell, not the cache).
          for (const row of fresh) warmNotificationTarget(row);
          // Looking at that chat already? No toast, no sound — the row
          // is quietly read (Slack's "you're already there").
          const here = (row: NotificationRow) => isTalkRow(row) && inFront() && isScopeOpen(row);
          const visible = fresh.filter((row) => !here(row));
          for (const row of fresh) if (here(row)) readNotification(row.id);
          if (visible.length === 0) continue;
          fresh.splice(0, fresh.length, ...visible);
          // Status gates (Slack-style): DND silences everything; outside
          // work hours only direct-level mentions toast. The rows are
          // still in the bell either way — nothing is lost, just quiet.
          if (dndActive()) continue;
          if (!insideWorkHours()) {
            const mentionsOnly = fresh.filter(
              (row) =>
                row.kind === 'mention' ||
                row.kind === 'reply' ||
                (row.kind === 'message' && !row.channel_name),
            );
            if (mentionsOnly.length === 0) continue;
            fresh.splice(0, fresh.length, ...mentionsOnly);
          }
          const meId = me()?.id ?? null;
          const lines = await wordsFor(fresh, meId);
          if (disposed) return;
          // Behind another tab or app the system says it, once.
          if (!inFront()) {
            if (await pushComesHere()) continue;
            chime();
            fresh.slice(0, 3).forEach((row, at) => void systemNotification(row, lines[at]!));
            continue;
          }
          chime();
          const added = fresh.map((row, at) => ({ ...row, key: row.id, ...lines[at]! }));
          const same = (one: Toast, other: Toast) =>
            one.key === other.key || Boolean(one.channel_id && one.channel_id === other.channel_id);
          setToasts((current) =>
            [
              ...added,
              // A talk is one toast, with its newest words.
              ...current.filter((toast) => !added.some((one) => same(one, toast))),
            ].slice(0, 4),
          );
          setTimeout(() => {
            const old = new Set(added.map((toast) => toast.key));
            setToasts((current) => current.filter((toast) => !old.has(toast.key)));
          }, 6000);
        }
      } catch {
        // the feed is best effort — the dashboard inbox still renders
      }
    })();
    return () => {
      document.removeEventListener('visibilitychange', onReturn);
      cleanup?.();
    };
  });

  onCleanup(() => {
    seen.clear();
  });

  return (
    // The app-level panel boundary (card #118): the feed renders in the
    // toast corner, so its failure face does too — one broken
    // notification row must never take the page behind it down.
    <PanelBoundary name="notifications" route="app">
      <div class="pointer-events-none fixed right-orb-4 bottom-orb-4 z-[70] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-orb-2">
        <For each={toasts()}>
          {(toast) => (
            <div class="pointer-events-auto flex flex-col gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-3 text-left text-orb-md text-orb-text shadow-orb-2 hover:border-orb-line-2">
              <div class="flex items-start gap-orb-3">
                <Avatar
                  name={toast.actor_name ?? 'Someone'}
                  src={toast.actor_photo ?? undefined}
                  size={32}
                />
                <button
                  type="button"
                  class={['min-w-0 flex-1 rounded-orb-xs text-left', FOCUS]}
                  onClick={() => open(toast)}
                >
                  <span class="block font-medium break-words">{toast.text}</span>
                  <Show when={toast.detail}>
                    <span class="line-clamp-2 text-orb-sm break-words text-orb-text-2">
                      {toast.detail}
                    </span>
                  </Show>
                </button>
                <IconButton icon="x" size="sm" label="Dismiss" onClick={() => dismiss(toast.key)} />
              </div>
              {/* Access requests are actionable right here — grant or deny
                without leaving the screen you're on. */}
              <Show when={toast.kind === 'access_request'}>
                <div class="flex gap-orb-2 pl-11">
                  <Button size="sm" busy={toast.busy} onClick={() => void resolve(toast, true)}>
                    Grant access
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={toast.busy}
                    onClick={() => void resolve(toast, false)}
                  >
                    Deny
                  </Button>
                </div>
              </Show>
            </div>
          )}
        </For>
      </div>
    </PanelBoundary>
  );
}
