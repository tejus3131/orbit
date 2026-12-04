// RouteBoundary (card #118, tier 2): the boundary between the route
// outlet and the app boundary — the branded full-page face for an error
// the panels did not catch, with the app's header still above it
// (App.tsx mounts this inside the app chrome, outside the nav).
//
// A catalogue cause still picks its honest variant (#119's bridge):
// NOT_FOUND → 404, FORBIDDEN → 403, RATE_LIMITED → 429, with the SSR
// status the preset carries. Anything else is the 500 page with Retry
// (a reset — the route subtree re-mounts), Go back, and Copy error ID;
// the ID is the one the `ui_error` telemetry event carries.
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
import {
  statusVariantForCause,
  VARIANT_HTTP_STATUS,
  type StatusVariant,
} from '../lib/errors/status-variant';
import { signInHref } from '../lib/next-path';
import { captureUiError } from '../lib/telemetry';

/** A stable route name for telemetry — the same vocabulary the perf
 * marks use ('board', 'search', …), so a `ui_error` slices next to
 * `page_open`/`panel_open` without leaking ids from the raw path. */
export function routeNameOf(pathname: string): string {
  if (pathname === '/' || pathname === '') return 'dashboard';
  if (pathname === '/search') return 'search';
  if (pathname === '/profile') return 'profile';
  if (pathname.startsWith('/b/')) return 'board';
  if (pathname.startsWith('/w/') && pathname.endsWith('/members')) return 'members';
  if (pathname.startsWith('/w/') && pathname.includes('/tags/')) return 'tags';
  if (pathname.startsWith('/w/') && pathname.includes('/t/')) return 'team';
  if (pathname.startsWith('/w/')) return 'ws-detail';
  if (pathname.startsWith('/u/')) return 'profile-view';
  if (pathname.startsWith('/connection/')) return 'connection';
  if (pathname.startsWith('/invite/')) return 'invite';
  return 'other';
}

/** The route-level fallback. Mounted once per caught error — the error
 * ID and its telemetry event are created exactly once per occurrence. */
function RouteError(props: { variant: StatusVariant; error: () => unknown; reset: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const errorId = crypto.randomUUID();
  onSettled(() => {
    captureUiError({
      panel: 'route',
      route: routeNameOf(location.pathname),
      code:
        readOrbitError(props.error())?.code ??
        (isAuthRequired(props.error()) ? 'AUTH_REQUIRED' : 'UNKNOWN'),
      errorId,
    });
    // Auth errors redirect instead of rendering — the panel boundary
    // does the same for its panel; here the whole route cannot work.
    // (SSR rendered the 401 page above; a mid-stream redirect would be
    // a lie about what shipped.)
    if (isAuthRequired(props.error()) && !import.meta.env.SSR) {
      navigate(signInHref(location.pathname + location.search));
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
        const variant = statusVariantForCause(error()) ?? '500';
        httpStatus(VARIANT_HTTP_STATUS[variant] ?? 500);
        return <RouteError variant={variant} error={error} reset={reset} />;
      }}
    >
      {props.children}
    </Errored>
  );
}
