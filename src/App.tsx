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
import { Router } from './router';
import { forwardAddress, isAppPath, needsTerms, welcomeHref } from './lib/nav/addresses';
import { installHistory } from './lib/nav/history';
import { forgetPlaces } from './lib/nav/places';
import { PublicHeader } from './components/PublicHeader';
import { endServerSession, getMe, signOut } from './lib/auth';
import { isAuthRequired } from './lib/auth-required';
import { clearSentTo } from './lib/signin-sent';
import { closedCountry } from './lib/closed-country';
import { neverAccepted } from './lib/consent-rules';
import { isShellDocument } from './lib/offline-query';
import { connectivity, onConnectivityChange } from './lib/offline-state';
import { flushPendingSignOut, pendingSignOut } from './lib/offline-identity';
import { mountOfflineQueue } from './lib/offline-queue';
import { armSignOut, broadcastSessionEnded, onSessionEnded } from './lib/session-events';
import { homeLandingSettled, afterSessionEnd } from './lib/next-path';
import {
  ensureServiceWorker,
  swNavigated,
  swPageFailed,
  watchMissingChunks,
} from './lib/sw-update';
import { trackingNoticeOpen } from './lib/tracking-choice';
import { StatusPage } from './components/StatusPage';
import { RouteBoundary } from './components/RouteBoundary';
import { VARIANT_HTTP_STATUS, statusVariantForCause } from './lib/errors/status-variant';
import { reportClientError } from './lib/errors/report';
import { routeNameOf } from './lib/route-name';
import { ThemeSync } from './components/ThemeSync';
import { FlagSync } from './components/FlagSync';
import { NotificationFeed } from './components/NotificationFeed';
import { PushSetup } from './components/PushSetup';
import { OfflinePredownload } from './components/OfflinePredownload';
import { TrackingNotice } from './components/TrackingNotice';
import { SwUpdateChip } from './components/SwUpdateChip';
import { ConnectionBanner } from './components/ConnectionBanner';
import { QueuePanel } from './components/QueuePanel';
import { question } from './lib/confirm';
import { OfflineToast, showOfflineToast } from './components/OfflineToast';
import { PageLoading } from './components/ui/Feedback';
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
// The frozen type token's face (docs/standards/design-system.md — one family).
// The self-hosted @font-face in app.css serves the latin subset from
// /fonts (preloaded in Document.tsx); the fontsource import keeps the
// other subsets (cyrillic, greek) available for non-latin content.
import '@fontsource-variable/inter';
import './app.css';

// Before the router writes its first entry (ADR-0036).
installHistory();

// Instead of everything below, where Orbit is not open. Nobody else loads it.
const ClosedApp = lazy(() => import('./components/closed/ClosedApp'));

const ConfirmHost = lazy(() =>
  import('./components/ConfirmHost').then((m) => ({ default: m.ConfirmHost })),
);

// The frame is its own chunk: public pages do not pay for it.
const Frame = lazy(() => import('./components/frame/Frame'));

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
    // An old tab after a release: the update is the likeliest cure.
    if (props.variant === '500' || props.variant === 'offline') swPageFailed();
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
      window.location.assign(afterSessionEnd(location.pathname + location.search));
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
        // Where Orbit is not open (ADR-0046) nothing below exists: the router
        // makes a page, and starts its reads, only when `props.children` is
        // drawn. Decided once: the document says it and it never changes.
        if (closedCountry()) {
          return (
            <Loading fallback={<PageLoading />}>
              <ClosedApp me={me} signOut={signOut}>
                {props.children}
              </ClosedApp>
            </Loading>
          );
        }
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
        // The server never knows the flag or whether an install card applies,
        // so those lazy pieces wait for the page to mount: mounting one while
        // the page hydrates breaks the frame's hydration.
        const [mounted, setMounted] = createSignal(false);
        onSettled(() => {
          setMounted(true);
        });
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
        onSettled(() => watchMissingChunks());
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
            // Signed in: the address typed to get here has done its job.
            if (id) clearSentTo();
            lastUserId = id;
            // #114 — a new session begins: whatever home landing the
            // previous end armed has long since happened.
            if (id) homeLandingSettled();
            cacheSetUser(id);
            forgetPlaces();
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
        // Signed-in pages live in the frame; the offline shell holds no
        // route, so it only decides once it has hydrated.
        const framed = () => routeReady() && isAppPath(location.pathname);
        // On a phone these cards cover the consent page's Allow button.
        const asking = () => location.pathname === '/mcp/authorize';
        // Old addresses forward (the server does it for page loads).
        const moved = () => forwardAddress(location.pathname, location.search);
        createEffect(
          () => moved(),
          (to) => {
            if (to) navigate(to, { replace: true });
          },
        );
        // Nobody uses the app before they agreed to the terms once. A new
        // sign-in is sent there by the server; this catches everyone else. A page
        // load, not a move inside the app: the answer often comes while this page
        // is still hydrating, and its frame would stay above the new page.
        createEffect(
          () => needsTerms(location.pathname) && neverAccepted(me()),
          (first) => {
            if (first) window.location.replace(welcomeHref(location.pathname + location.search));
          },
        );
        const page = () => (
          <Loading fallback={<PageLoading />}>
            <Show when={routeReady() && !moved()} fallback={<PageLoading />}>
              {/* The route boundary (card #118's tier 2): a route error
                renders the branded page with Retry / Go back / Copy error
                ID, the frame around it stays interactive. */}
              <RouteBoundary>{props.children}</RouteBoundary>
            </Show>
          </Loading>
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
                {/* A loading state is app chrome, not page content: no <main>
                  of its own beside the route's (#229). */}
                <Show
                  when={framed()}
                  fallback={
                    <div class="public-page">
                      <PublicHeader me={me} />
                      {page()}
                    </div>
                  }
                >
                  <Loading fallback={<PageLoading />}>
                    <Frame me={me}>{page()}</Frame>
                  </Loading>
                </Show>
                {/* Session-gated mounts: me() is a pending read and this
                  sits outside the route hold — its own boundary keeps a
                  normal request identical and lets the offline shell's
                  build render stream past it (#254). */}
                <Loading fallback={null}>
                  <Show when={me()}>
                    <NotificationFeed />
                    <PushSetup quiet={asking()} />
                    {/* The offline predownload (#259): quiet save-ahead,
                      mounted with its session-gated siblings. The session
                      is read inside its own effect compute, never here. */}
                    <OfflinePredownload me={me} />
                  </Show>
                </Loading>
                {/* The SW update chip — app-wide, not auth-gated (the update
                  applies whenever it's safe, signed in or not). */}
                <SwUpdateChip />
                <Loading fallback={null}>
                  <TrackingNotice me={me} signOut={signOut} />
                </Loading>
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
                {/* The one question before anything is taken away (ADR-0047).
                  The frame has its own; a public page loads it when asked. */}
                <Show when={mounted() && !framed() && question()}>
                  <Errored fallback={null}>
                    <Loading fallback={null}>
                      <ConfirmHost />
                    </Loading>
                  </Errored>
                </Show>
                {/* The install affordance — its lazy chunk loads only when
                  the gate can actually show something (an armed prompt,
                  or iOS instructions), never on a cold public-page visit. */}
                <Show when={mounted() && installCard() && !trackingNoticeOpen() && !asking()}>
                  <InstallCard />
                </Show>
                {/* The perf debug panel (?perf=1) — a devtool, mounted app-wide. */}
                <Show when={mounted() && perfOn()}>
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
