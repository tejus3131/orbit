import { Title } from '@solidjs/meta';
import { revalidate, useLocation, useNavigate } from '@solidjs/router';
import { httpStatus } from '@solidjs/web';
import {
  Errored,
  Loading,
  Show,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  onSettled,
} from 'solid-js';
import type { StatusVariant } from './lib/errors/status-variant';
import { paths, Router } from './router';
import { endServerSession, getMe } from './lib/auth';
import { isAuthRequired } from './lib/auth-required';
import { signInHref } from './lib/next-path';
import { isShellDocument } from './lib/offline-query';
import { connectivity, onConnectivityChange } from './lib/offline-state';
import { flushPendingSignOut, pendingSignOut } from './lib/offline-identity';
import { mountOfflineQueue } from './lib/offline-queue';
import {
  armSignOut,
  broadcastSessionEnded,
  homeLandingSettled,
  onSessionEnded,
} from './lib/session-events';
import { swNavigated, ensureServiceWorker } from './lib/sw-update';
import { StatusPage } from './components/StatusPage';
import { RouteBoundary } from './components/RouteBoundary';
import { VARIANT_HTTP_STATUS, statusVariantForCause } from './lib/errors/status-variant';
import { reportClientError } from './lib/errors/report';
import { routeNameOf } from './lib/route-name';
import { ThemeSync } from './components/ThemeSync';
import { FlagSync } from './components/FlagSync';
import { UserMenu } from './components/UserMenu';
import { WorkspaceSwitcher } from './components/WorkspaceSwitcher';
import { NotificationFeed } from './components/NotificationFeed';
import { NotificationBell } from './components/NotificationBell';
import { PushSetup } from './components/PushSetup';
import { OfflinePredownload } from './components/OfflinePredownload';
import { SwUpdateChip } from './components/SwUpdateChip';
import { ConnectionBanner } from './components/ConnectionBanner';
import { QueuePanel } from './components/QueuePanel';
import { OfflineToast, showOfflineToast } from './components/OfflineToast';
import { installOfflineBoardGuard } from './lib/offline-board-guard';
import { createInstallCardGate } from './components/InstallCard';
// The perf debug panel (?perf=1) — a devtool, so it ships as its own
// lazy chunk and only loads when the query asks for it (perf rule 9).
const PerfPanel = lazy(() =>
  import('./components/PerfPanel').then((m) => ({ default: m.PerfPanel })),
);
import { perfActive } from './lib/perf';
import { cachePersist, cachePurge, cacheSetUser } from './lib/cache';
import { outboxPurgeUser } from './lib/outbox-store';
import { installUnloadGuard } from './lib/unload-guard';
import { appName } from './lib/brand';
import { EntityContext, createEntityStore } from './lib/entity-store';
import { OpFailuresProvider, createOpFailures } from './lib/op-failures';
import { OpFailuresTray } from './components/OpFailuresTray';
// The frozen type token's face (docs/standards/design-system.md — one family).
// The self-hosted @font-face in app.css serves the latin subset from
// /fonts (preloaded in Document.tsx); the fontsource import keeps the
// other subsets (cyrillic, greek) available for non-latin content.
import '@fontsource-variable/inter';
import './app.css';

/** The app boundary's fallback face (card #118 tier 3, reported since
 * #122): the matching status page with the SAME error ID the boundary's $exception
 * event carries — the tier-1/2 pattern, so a user report and the
 * telemetry line up at every level. Mounted once per caught error. */
function AppBoundaryError(props: {
  variant: StatusVariant;
  error: () => unknown;
  reset: () => void;
}) {
  const location = useLocation();
  const errorId = crypto.randomUUID();
  onSettled(() => {
    // The sanitized report (card #122): name, code, route pattern,
    // release and this ID — never the message.
    reportClientError({
      source: 'app',
      error: props.error(),
      route: routeNameOf(location.pathname),
      errorId,
    });
    // #251 — a session refusal never renders the 401 face on the
    // client: this boundary sees the CHROME's session reads (the
    // switcher's workspaces query), and a dead session must leave for
    // sign-in with the return path — the same document load as the
    // route boundary, for the same stale getMe-cache reason.
    if (isAuthRequired(props.error()) && !import.meta.env.SSR) {
      window.location.assign(signInHref(location.pathname + location.search));
    }
  });
  return (
    <Show
      when={props.variant === '500'}
      fallback={<StatusPage variant={props.variant} errorId={errorId} copyErrorId />}
    >
      <StatusPage
        variant="500"
        primary={{ label: 'Retry', onClick: () => props.reset() }}
        errorId={errorId}
        copyErrorId
      />
    </Show>
  );
}

function RouteLoading() {
  return (
    <div role="status" class="p-6 text-sm text-neutral-500 dark:text-neutral-400">
      Loading…
    </div>
  );
}

// The install affordance — engagement-gated, dismissible, its own lazy
// chunk (perf rule 9). The gate below is what arms the chunk: an
// ungated mount would load it on every route (InstallCard.tsx explains
// why that races route transitions and perf measurement).
const InstallCard = lazy(() =>
  import('./components/InstallCardView').then((m) => ({ default: m.InstallCardView })),
);

export default function App() {
  const installCard = createInstallCardGate();
  return (
    <Router>
      {(props) => {
        // query() reads the router cache, so the memo must live inside the
        // Router context — App's body is outside it.
        const me = createMemo(() => getMe());
        const location = useLocation();
        // The app's one entity store (L2): every surface reads entities
        // through its selectors. Created here — once per app on the
        // client, once per request on the server (module state would leak
        // across requests).
        const entities = createEntityStore();
        // The failed-writes tray (#121), created here for the same reasons.
        const failures = createOpFailures();
        // The offline queue (#256): the public queue API + the app-wide
        // drainer, one per browser. Mounted here (not on a route) so it
        // wakes on app start and every reconnect from any screen; the
        // session memo is its user gate — never another account's queue.
        mountOfflineQueue(() => me()?.id);
        // The perf flag's ACCESSOR, created once (reads ?perf=1/0 and
        // localStorage); Show reads it below so the panel reacts to the
        // URL param and its own Close button.
        const perfOn = perfActive();
        // Ask the browser not to evict the cache under storage pressure
        // (best-effort, client-only — see lib/cache.ts).
        onSettled(() => {
          cachePersist();
          // #254 — the offline shell belongs to every visit: a
          // never-signed-in device must find the worker registered, or
          // its offline reloads can never be served at all (PushSetup,
          // the push registrar, is session-gated).
          void ensureServiceWorker();
          // #146 — warn on unload only when pending ops would be lost
          // (the durable outbox unavailable); returned so it uninstalls
          // with the app root.
          return installUnloadGuard();
        });
        const navigate = useNavigate();
        onSettled(() =>
          installOfflineBoardGuard(
            (href) => navigate(href),
            () => showOfflineToast("You're offline — can't open this board"),
          ),
        );
        // The offline shell holds no route (isShellDocument): render it
        // client-side once the shell has hydrated. Every other document
        // renders its route straight away.
        const [routeReady, setRouteReady] = createSignal(!isShellDocument());
        onSettled(() => {
          setRouteReady(true);
        });
        // #254 — the offline sign-out's server half and the reconnect
        // refresh: a pending sign-out ends the server session the
        // moment the network answers (wrapped reads stay off the
        // network while the flag is set, so nothing uses the session
        // first), and every read revalidates itself when connectivity
        // returns — no signed-out flash, no manual reload.
        onSettled(() => {
          let online = connectivity() !== 'offline';
          const settle = async () => {
            // Still unreachable: the flag keeps reads local.
            if (!(await flushPendingSignOut(endServerSession))) return;
            revalidate();
          };
          if (pendingSignOut()) void settle();
          return onConnectivityChange(() => {
            const next = connectivity() !== 'offline';
            if (next && !online) void settle();
            online = next;
          });
        });
        // Scope the cache AND the entity store to the signed-in user: a
        // session that ends without the sign-out form (expiry, a 401
        // bounce) cannot seed the next user's warm opens with the
        // previous user's content.
        let lastUserId: string | undefined;
        // #114 — set when a sibling broadcast an explicit sign-out of
        // THIS tab's user: after the revalidation flips the session read,
        // land on the signed-out home — the same place the signing-out
        // tab itself lands (the redirect in its action).
        let homeOnSessionEnd = false;
        createEffect(
          () => me()?.id ?? '',
          (id) => {
            if (lastUserId !== undefined && lastUserId !== id) {
              entities.clear();
              failures.clear();
              // #114 — the session that filled this tab's memory just
              // ended, by whichever path. Sibling tabs that are parked
              // on a quiet stream may not hear it from the server for
              // up to an access token's hour — this is the at-once
              // word, and it speaks the strong truth when this tab's
              // sign-out armed it (the arm is consumed here).
              if (lastUserId) broadcastSessionEnded(lastUserId);
              if (homeOnSessionEnd) {
                homeOnSessionEnd = false;
                navigate('/');
              }
            }
            lastUserId = id;
            // #114 — a new session begins: whatever home landing the
            // previous end armed has long since happened.
            if (id) homeLandingSettled();
            cacheSetUser(id);
          },
        );
        // #114 — a sibling tab ended this user's session: this tab
        // still holds the signed-in surface in memory, and the cookies
        // it would need to learn the truth on its own are already gone.
        // An explicit sign-out purges this tab's copy of the ended
        // session's data too — the data cache and the queued writes go
        // in every tab, not just the signing-out one (ADR-0022 pt 6) —
        // and arms this tab's own flip, so its echo to further siblings
        // speaks the same explicit truth instead of a weaker duplicate.
        // A mere expiry keeps them (ADR-0022: offline reloads paint
        // from the cache); #251 carries each page the rest of the way
        // when its own stream refuses. The user-id effect above clears
        // the entity store and lands the tab on home as the read flips.
        onSettled(() =>
          onSessionEnded(({ userId, explicit }) => {
            if (me()?.id !== userId) return;
            if (explicit) {
              cachePurge();
              outboxPurgeUser(userId);
              armSignOut(userId);
              homeOnSessionEnd = true;
            }
            // The session read answers for the whole chrome — the flip
            // effect above (and the #251 machinery under any live
            // route) finishes the job from here.
            revalidate();
          }),
        );
        // SPA navigations never trigger the browser's SW update check —
        // each app-route navigation asks the registration to check here.
        createEffect(
          () => location.pathname,
          (path) => {
            swNavigated(path);
          },
        );
        return (
          <EntityContext value={entities}>
            <OpFailuresProvider api={failures}>
              {/* The app-level failure face (card #119): ONE boundary over
                the app's whole chrome + route outlet that picks the page
                from the thrown cause via the error catalogue — the LAST
                resort (card #118's tier 3). Panel boundaries catch panel
                failures first and RouteBoundary (just inside) catches
                route ones, so this sees the chrome no inner tier can:
                the nav's and the feed/push mounts' session reads — a
                failure there used to escape every app boundary and land
                in the framework's bare "Uncaught Client Exception" face.
                A network failure reads as the offline page (the shared
                classifier, lib/errors/network.ts). The status write is
                best-effort SSR (a no-op in the browser; late after the
                head has flushed). Since #122 it reports like the other
                tiers, and the ID it shows is the event's. */}
              <Errored
                fallback={(err, reset) => {
                  // Same pattern as the route boundary: the variant pick
                  // and the best-effort SSR status write happen in the
                  // fallback itself. `offline` declares no SSR status
                  // (client-only variant) — the write is skipped, not
                  // faked as 500.
                  const variant = statusVariantForCause(err()) ?? '500';
                  const status = VARIANT_HTTP_STATUS[variant];
                  if (status !== null) httpStatus(status);
                  return <AppBoundaryError variant={variant} error={err} reset={reset} />;
                }}
              >
                <Title>{appName}</Title>
                <ThemeSync me={me} />
                {/* The flag runtime's client half: posthog-js identity +
                  workspace override lifecycle, and snapshot refresh on
                  context changes (ADR-17). */}
                <FlagSync me={me} />
                <nav class="sticky top-0 z-40 flex h-12 items-center justify-between border-b border-neutral-200 bg-white/80 px-4 backdrop-blur dark:border-neutral-800 dark:bg-neutral-950/80">
                  <a href={paths()} class="flex items-center gap-2">
                    <span class="flex h-5 w-5 items-center justify-center rounded bg-indigo-600 text-[11px] font-bold text-white">
                      F
                    </span>
                    <span class="text-sm font-semibold tracking-tight">{appName}</span>
                  </a>
                  {/* The switcher reads the workspaces query — a pending
                    read, so it sits in its own hold like the auth area
                    beside it (#254: the offline shell's build render
                    streams a neutral placeholder here, and a normal
                    request resolves it before the boundary shows).
                    #251: the read refuses a dead session positively
                    now; the switcher gates itself on me() so the
                    anonymous visitor never reads it (public pages
                    serialize a clean payload), and this Errored
                    boundary is the quiet surface for a mid-use
                    refusal — Solid 2's boundaries are async-aware,
                    so the read's later rejection lands here as the
                    refusal itself (the empty switcher is the honest
                    face while the dashboard's own read carries the
                    user to sign-in). Any other error — a transient
                    network failure — escapes upward to the app
                    boundary as before. */}
                  <Loading fallback={<span />}>
                    <Errored
                      fallback={(err) => {
                        if (!isAuthRequired(err())) throw err();
                        return <span />;
                      }}
                    >
                      <WorkspaceSwitcher me={me} />
                    </Errored>
                  </Loading>
                  {/* The auth area reads getMe() — a pending read — so it sits
                  inside its own hold rather than the page-level one. */}
                  <Loading fallback={<span />}>
                    <Show
                      when={me()}
                      fallback={
                        <a
                          href={paths['sign-in']()}
                          class="rounded-lg px-3 py-1.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white"
                        >
                          Sign in
                        </a>
                      }
                    >
                      {(profile) => (
                        <span class="flex items-center gap-2">
                          {/* The failures tray's badge (#121): unresolved
                            failed writes, app-wide. */}
                          <OpFailuresTray />
                          <NotificationBell />
                          <UserMenu profile={profile} />
                        </span>
                      )}
                    </Show>
                  </Loading>
                </nav>
                {/* A loading state is app chrome, not page content. A <main>
                  here sits beside the mounted route's own <main> whenever
                  both are on screen (a streamed SSR shell, a slow client
                  navigation, a hydration-detached copy) — two landmarks,
                  #229. A plain div with role="status" announces the wait
                  without claiming one (docs/standards/accessibility.md). */}
                <Loading fallback={<RouteLoading />}>
                  <Show when={routeReady()} fallback={<RouteLoading />}>
                    {/* The route boundary (card #118's tier 2): a route
                      error renders the branded page with Retry / Go back /
                      Copy error ID, the nav header above stays
                      interactive. */}
                    <RouteBoundary>{props.children}</RouteBoundary>
                  </Show>
                </Loading>
                {/* Session-gated mounts: me() is a pending read and this
                  sits outside the route hold — its own boundary keeps a
                  normal request identical and lets the offline shell's
                  build render stream past it (#254). */}
                <Loading fallback={null}>
                  <Show when={me()}>
                    <NotificationFeed />
                    <PushSetup />
                    {/* The offline predownload (#259): quiet save-ahead,
                      mounted with its session-gated siblings. The session
                      is read inside its own effect compute, never here. */}
                    <OfflinePredownload me={me} />
                  </Show>
                </Loading>
                {/* The SW update chip — app-wide, not auth-gated (the update
                  applies whenever it's safe, signed in or not). */}
                <SwUpdateChip />
                {/* The offline banner — passive, never blocks editing. */}
                <ConnectionBanner />
                {/* The offline queue panel (#258) — the banner (offline)
                  and its red chip (online, refused work) open it. Reads
                  ONLY the queue API, never the session memo: the queue
                  is user-scoped inside lib/offline-queue (a signed-out
                  device sees an empty queue, so nothing renders), and a
                  session read here would rebuild the whole app tree. */}
                <QueuePanel />
                {/* The offline toast (card #255) — quiet "can't open" notes. */}
                <OfflineToast />
                {/* The install affordance — its lazy chunk loads only when
                  the gate can actually show something (an armed prompt,
                  or iOS instructions), never on a cold public-page visit. */}
                <Show when={installCard()}>
                  <InstallCard />
                </Show>
                {/* The perf debug panel (?perf=1) — a devtool, mounted app-wide. */}
                <Show when={perfOn()}>
                  <PerfPanel />
                </Show>
              </Errored>
            </OpFailuresProvider>
          </EntityContext>
        );
      }}
    </Router>
  );
}
