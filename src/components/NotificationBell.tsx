// The bell: the count, the live inbox behind it, and what each action in the
// panel does. The panel itself is a lazy chunk (inbox/InboxPanel).
import { Show, createEffect, createMemo, createSignal, lazy, onCleanup, onSettled } from 'solid-js';
import { useLocation, useNavigate } from '@solidjs/router';

import {
  getMyInboxPage,
  markInboxSeen,
  markNotificationSeen,
  type NotificationRow,
} from '../lib/notifications';
import { isChatRow, hrefToPath, notificationHref } from '../lib/notification-text';
import { isRowSeen, markSeenOptimistic, markUnseenOptimistic } from '../lib/inbox-seen';
import { stampBoardChatSeen } from '../lib/board-chat-seen';
import { markSeen } from '../lib/seen';
import { setInboxRows } from '../lib/inbox-rows';
import type { InboxGroup } from '../lib/inbox-groups';
import { inviteTokenOf } from '../lib/invite-link';
import { openGlance, type Glance } from '../lib/nav/glance';
import { cachedStream, type CancellableStream } from '../lib/cache';
import { showUnread } from '../lib/unread-mark';
import { useOffline } from '../lib/use-offline';
import { getMe } from '../lib/auth';
import { captureNotificationClicked } from '../lib/telemetry';
import { armNotifCardJourney } from '../lib/notif-journey';
import type { InboxActions } from './inbox/InboxItem';
import type { InboxView } from './inbox/InboxPanel';
import { LazyPanel, PanelWaiting } from './LazyPanel';
import { INBOX_FRAME } from './inbox/frame';
import { Icon } from './ui/Icon';
import { FOCUS } from './ui/styles';

const InboxPanel = lazy(() => import('./inbox/InboxPanel'));
/** Fetched once the page is idle, so the bell opens offline too. */
const warmPanel = () => void import('./inbox/InboxPanel').catch(() => {});

export function NotificationBell() {
  const navigate = useNavigate();
  const location = useLocation();
  const me = createMemo(() => getMe());
  // Card #293: the inbox's source lives in the dynamically-imported
  // notifications-rt module (the shell's budget carries no transport):
  // the personal topic (user:<uid>), each id-only notice driving the ONE
  // joined re-read — the only path since #296.
  // #241 — the shell owns this subscription for as long as it is signed
  // in: sign-out unmounts the bell (a route change to /auth), and a
  // raw for-await parks on the quiet inbox channel forever — the cancel
  // releases the wire with the chrome instead of holding it to tab close.
  let owned: CancellableStream<NotificationRow[]> | null = null;
  let disposed = false;
  onCleanup(() => {
    glance?.release();
    disposed = true;
    owned?.cancel();
  });
  const [rows, setRows] = createSignal<NotificationRow[]>([]);
  const [open, setOpen] = createSignal(false);
  const [view, setView] = createSignal<InboxView>({
    all: false,
    filter: 'all',
    open: null,
    kept: [],
    chat: false,
  });
  const [ready, setReady] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  // ── older pages (#225): the live inbox carries the newest 50 ─────────
  // Older pages load on demand into `older` (each page newest-first,
  // appended older-than-the-last) and the merged pool feeds every
  // section — live rows win on the (defensive) id dedupe.
  const PAGE = 50;
  const offline = useOffline();
  const [older, setOlder] = createSignal<NotificationRow[]>([]);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [noMore, setNoMore] = createSignal(false);
  const allRows = () => {
    const seen = new Set<string>();
    return [...rows(), ...older()].filter((row) =>
      seen.has(row.id) ? false : (seen.add(row.id), true),
    );
  };
  const loadMore = async () => {
    if (offline() || loadingMore() || noMore()) return;
    const pool = allRows();
    const oldest = pool[pool.length - 1];
    if (!oldest) return;
    setLoadingMore(true);
    try {
      const page = await getMyInboxPage({ createdAt: oldest.created_at, id: oldest.id }, PAGE);
      setOlder((pages) => [...pages, ...page]);
      if (page.length < PAGE) setNoMore(true);
    } catch {
      // best effort — the button stays for another try
    } finally {
      setLoadingMore(false);
    }
  };

  // Answers given from the panel, by notification id — an invite stays
  // locked in its answered state even across bell re-opens (the invite
  // itself and the workspace membership live server-side).
  const [inviteAnswers, setInviteAnswers] = createSignal<Record<string, 'accepted' | 'declined'>>(
    {},
  );
  let button: HTMLButtonElement | undefined;
  let glance: Glance | null = null;

  const show = () => {
    // A new visit keeps only what is still expanded.
    setView((now) => ({ ...now, kept: now.open ? [now.open] : [] }));
    glance = openGlance(() => setOpen(false));
    setOpen(true);
  };
  const close = () => {
    glance?.close();
    setOpen(false);
    button?.focus();
  };
  // Going elsewhere by any route (a link, ⌘K, a key) puts the panel away.
  createEffect(
    () => location.pathname + location.search,
    () => {
      glance?.release();
      setOpen(false);
    },
  );

  const listen = async () => {
    setFailed(false);
    try {
      // The saved-copy wrap (#259): the seed paints the last saved inbox at
      // once, every live value refreshes the copy, and a transport failure
      // leaves the saved rows standing. The source lives in the
      // dynamically-imported module: the shell's budget does not carry it.
      const stream = cachedStream('inbox', () =>
        import('../lib/notifications-rt').then((m) => m.inboxSource(() => me()?.id ?? null)),
      );
      if (disposed) {
        stream.cancel();
        return;
      }
      owned?.cancel();
      owned = stream;
      let landed = false;
      for await (const next of stream) {
        landed = true;
        setRows(next);
        setInboxRows(next);
        setReady(true);
      }
      // A failed first read ends the stream quietly: say so.
      if (!landed && !disposed) setFailed(true);
    } catch {
      setFailed(true);
    }
  };

  // The inbox is live; rows land here once (shared liveQuery channel).
  onSettled(() => {
    void listen();
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warmPanel);
    else window.setTimeout(warmPanel, 2000);
    // Ahead of the card and settings panels underneath, so one Esc closes one
    // thing. A dialog, a menu or a text field outside the panel goes first.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !open() || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [popover]:popover-open')) return;
      const target = event.target as HTMLElement;
      if (target.matches('input, textarea, [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const unread = () => allRows().filter((row) => !isChatRow(row) && !isRowSeen(row));

  // The tab and the installed app's icon, for when Orbit is not in front.
  createEffect(
    () => unread().length,
    (count) => showUnread(count),
  );
  onCleanup(() => showUnread(0));

  // The badge's exact visible text (it caps at "9+"). The accessible name
  // must contain it: with a count showing, the button's visible text is
  // human-interpretable, so axe's label-content-name-mismatch demands the
  // name contain it — unparenthesised, because axe strips parentheticals
  // from the name before matching ("(1 unread)" would never contain "1"),
  // and aria-hidden on the emoji/badge is irrelevant: the rule measures
  // VISUALLY visible text. Emoji-only content (0 unread) is
  // uninterpretable, so the rule sleeps — which is why this only surfaced
  // once #339's seed gave the owner her first unread notification.
  const badgeText = () => {
    const count = unread().length;
    return count > 9 ? '9+' : String(count);
  };
  const bellLabel = () =>
    unread().length > 0 ? `Notifications, ${badgeText()} unread` : 'Notifications';

  const goTo = (row: NotificationRow) => {
    captureNotificationClicked({ kind: row.kind, createdAt: row.created_at });
    // The budgeted journey (card #139): a card row's click to open is one
    // perf mark, armed here exactly as on a toast.
    if (row.card_id) armNotifCardJourney(row.card_id);
    const href = hrefToPath(notificationHref(row));
    // Already there: there is nothing to go on to, only the panel to put away.
    if (href === location.pathname + location.search) return close();
    glance?.release();
    setOpen(false);
    navigate(href);
  };

  /** Reading a chat/mention row clears its on-screen indicator too:
   *  the board chat's dot and the card's unseen-comments badge. */
  const clearIndicators = (row: NotificationRow) => {
    if (row.kind !== 'chat' && row.kind !== 'mention' && row.kind !== 'comment') return;
    if (row.card_id) markSeen(row.card_id, Number.MAX_SAFE_INTEGER);
    // The board stamp advances to the notification's instant (server
    // clock) — never the client's wall clock, which could run fast and
    // permanently swallow future messages into "seen".
    else if (row.board_id) stampBoardChatSeen(row.board_id, +new Date(row.created_at));
  };

  const readRows = (list: NotificationRow[]) => {
    const fresh = list.filter((row) => !isRowSeen(row));
    for (const row of fresh) clearIndicators(row);
    markSeenOptimistic(...fresh.map((row) => row.id));
    for (const row of fresh) void markNotificationSeen(row.id).catch(() => {});
  };

  const readAll = () => {
    for (const row of unread()) clearIndicators(row);
    markSeenOptimistic(...unread().map((row) => row.id));
    void markInboxSeen().catch(() => {});
  };

  const actions: InboxActions = {
    meId: () => me()?.id ?? null,
    offline,
    toggle: (group: InboxGroup) => {
      const opening = view().open !== group.key;
      setView((now) => ({
        ...now,
        open: opening ? group.key : null,
        kept: [...now.kept, group.key],
      }));
      // Expanding reads it (decision O1); offline nothing is written.
      if (opening && !offline()) readRows(group.rows);
    },
    read: (group) => readRows(group.rows),
    unread: (group) => {
      markUnseenOptimistic(...group.rows);
      setView((now) => ({ ...now, open: null, kept: now.kept.filter((key) => key !== group.key) }));
      for (const row of group.rows) void markNotificationSeen(row.id, false).catch(() => {});
    },
    goTo,
    inviteAnswer: (row) => inviteAnswers()[row.id] ?? null,
    answerInvite: (row, state) => {
      // Lock every row carrying the same invite token: a re-invite made
      // several notifications.
      const token = inviteTokenOf(row);
      setInviteAnswers((current) => {
        const next = { ...current, [row.id]: state };
        for (const other of allRows()) if (inviteTokenOf(other) === token) next[other.id] = state;
        return next;
      });
      // An accept shows on every device by itself (#140) and stays under
      // Unread, so the answer is seen. Only a decline is written.
      if (state === 'declined') readRows([row]);
    },
  };

  return (
    <div class="relative">
      <button
        ref={button}
        type="button"
        title="Notifications"
        aria-label={bellLabel()}
        aria-expanded={open() ? 'true' : 'false'}
        class={[
          'relative inline-flex size-(--orb-control-md) items-center justify-center rounded-orb-sm text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:size-11',
          FOCUS,
        ]}
        onClick={() => (open() ? close() : show())}
      >
        <Icon name="bell" size={20} />
        <Show when={unread().length > 0}>
          <span class="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-orb-full bg-orb-accent px-1 text-orb-xs font-bold text-orb-on-accent">
            {badgeText()}
          </span>
        </Show>
      </button>

      <Show when={open()}>
        <LazyPanel
          name="inbox"
          route="app"
          what="your notifications"
          onFail={close}
          waiting={
            <aside aria-label="Notifications" class={INBOX_FRAME}>
              <PanelWaiting />
            </aside>
          }
        >
          <InboxPanel
            rows={allRows()}
            ready={ready()}
            failed={failed()}
            onRetry={() => void listen()}
            view={view()}
            onView={(next) => setView((now) => ({ ...now, ...next }))}
            actions={actions}
            onReadAll={readAll}
            onClose={close}
            more={{
              // A first page that isn't full is the whole inbox.
              can: !noMore() && allRows().length >= PAGE,
              loading: loadingMore(),
              load: () => void loadMore(),
            }}
          />
        </LazyPanel>
      </Show>
    </div>
  );
}
