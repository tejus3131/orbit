// RouteBoundary (card #118, tier 2): the boundary between the route
// outlet and the app boundary — the branded full-page face for an error
// the panels did not catch, with the app's header still above it
// (App.tsx mounts this inside the app chrome, outside the nav).
//
// A catalogue cause still picks its honest variant (#119's bridge):
// NOT_FOUND → 404, FORBIDDEN → 403, RATE_LIMITED → 429, with the SSR
// status the preset carries. Anything else is the 500 page with Retry
// (a reset — the route subtree re-mounts), Go back, and Copy error ID;
// the ID is the one the boundary's `$exception` event carries.
//
// AuthRequired never renders: on the client the boundary redirects to
// sign-in (the href carries `next`, so the ceremony lands back here);
// SSR renders the 401 page with its status — a redirect mid-stream
// would be a lie about what shipped.
import { httpStatus } from '@solidjs/web';
import { useLocation, useNavigate } from '@solidjs/router';
import { Errored, onSettled } from 'solid-js';
import type { ParentProps } from 'solid-js';

import { StatusPage } from './StatusPage';
import type { StatusAction } from './StatusPage';
import { isAuthRequired } from '../lib/auth-required';
import { readOrbitError } from '../lib/errors/catalogue';
import { isNetworkFailure } from '../lib/errors/network';
import { reportClientError } from '../lib/errors/report';
import {
  statusVariantForCause,
  VARIANT_HTTP_STATUS,
  type StatusVariant,
} from '../lib/errors/status-variant';
import { afterSessionEnd } from '../lib/next-path';
import { routeNameOf } from '../lib/route-name';
import { swPageFailed } from '../lib/sw-update';

// Kept as this module's export (the tests import it from here): the
// stable route names live in src/lib/route-name.ts now that the client
// reporter (card #122) and the server logger read them too.
export { routeNameOf } from '../lib/route-name';

/** The route-level fallback. Mounted once per caught error — the error
 * ID and its telemetry event are created exactly once per occurrence. */
function RouteError(props: { variant: StatusVariant; error: () => unknown; reset: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const errorId = crypto.randomUUID();
  onSettled(() => {
    // An old tab after a release: the update is the likeliest cure.
    if (props.variant === '500' || props.variant === 'offline') swPageFailed();
    // The sanitized report (card #122): name, code, route pattern,
    // release and this ID — never the message.
    reportClientError({
      source: 'route',
      error: props.error(),
      route: routeNameOf(location.pathname),
      errorId,
      code:
        readOrbitError(props.error())?.code ??
        (isAuthRequired(props.error())
          ? 'AUTH_REQUIRED'
          : // The offline verdict is a class of its own, not UNKNOWN —
            // the shared classifier (lib/errors/network.ts) decides it.
            isNetworkFailure(props.error())
            ? 'OFFLINE'
            : 'UNKNOWN'),
    });
    // Auth errors redirect instead of rendering — the panel boundary
    // does the same for its panel; here the whole route cannot work.
    // (SSR rendered the 401 page above; a mid-stream redirect would be
    // a lie about what shipped.) A DOCUMENT load on the client, not a
    // client navigation (#251): the refused session leaves the
    // router's query cache still answering getMe with the signed-in
    // user, and a client navigation to /auth would bounce straight
    // back off its signed-in check — route and sign-in ping-ponging
    // while the cache is stale.
    if (isAuthRequired(props.error()) && !import.meta.env.SSR) {
      window.location.assign(afterSessionEnd(location.pathname + location.search));
    }
  });
  // Only the 500 page is a recoverable "try the route again": the
  // status variants (401/403/404/429) keep their preset actions.
  const primary = (): StatusAction | undefined =>
    props.variant === '500' ? { label: 'Retry', onClick: () => props.reset() } : undefined;
  const secondary = (): StatusAction | undefined =>
    props.variant === '500' ? { label: 'Go back', onClick: () => navigate(-1) } : undefined;
  return (
    <StatusPage
      variant={props.variant}
      errorId={errorId}
      primary={primary()}
      secondary={secondary()}
      copyErrorId
    />
  );
}

export function RouteBoundary(props: ParentProps) {
  return (
    <Errored
      fallback={(error, reset) => {
        // Same pattern as the app boundary: the variant pick and the
        // best-effort SSR status write happen in the fallback itself.
        // `offline` declares no SSR status (client-only variant) — the
        // write is skipped, not faked as 500.
        const variant = statusVariantForCause(error()) ?? '500';
        const status = VARIANT_HTTP_STATUS[variant];
        if (status !== null) httpStatus(status);
        return <RouteError variant={variant} error={error} reset={reset} />;
      }}
    >
      {props.children}
    </Errored>
  );
}
