// The bridge from the error catalogue (docs/standards/errors.md) to the
// branded status pages (card #119): a thrown catalogue code becomes the
// StatusPage variant to render, plus the HTTP status that page should
// carry. Pure data — no JSX — so both server and client can import it.
//
// Only three codes have an honest page-level state: NOT_FOUND (the page
// itself is gone), FORBIDDEN (the person lacks access), RATE_LIMITED (the
// one retryable code). The rest are op-level failures (VALIDATION,
// PRECONDITION, CONFLICT, OUT_OF_SCOPE, READ_ONLY) that surface inside a
// working page — mapping them to a full-page status would pretend the
// whole app failed. Callers keep their inline handling for those (null).
import { isAuthRequired } from '../auth-required';
import { isNetworkFailure } from './network';
import { readOrbitError, type ErrorCode } from './catalogue';

/** The fixed variant set — one source for the type and the playground's
 *  render-every-one fixture row. */
export const STATUS_VARIANTS = [
  '401',
  '403',
  '404',
  '410',
  '429',
  '500',
  '503',
  'offline',
] as const;

export type StatusVariant = (typeof STATUS_VARIANTS)[number];

/** The SSR HTTP status each variant carries; offline is client-only
 *  (the service worker serves it without a server in the loop). */
export const VARIANT_HTTP_STATUS: Record<StatusVariant, number | null> = {
  '401': 401,
  '403': 403,
  '404': 404,
  '410': 410,
  '429': 429,
  '500': 500,
  '503': 503,
  offline: null,
};

/** The variant for a catalogue code, or null when the code is an op-level
 *  failure no full page should express. */
export function statusVariantForCode(code: ErrorCode): StatusVariant | null {
  switch (code) {
    case 'NOT_FOUND':
      return '404';
    case 'FORBIDDEN':
      return '403';
    case 'RATE_LIMITED':
      return '429';
    default:
      return null;
  }
}

/** The variant for ANY thrown value: the no-session failure (#105) reads
 *  as 401, a network failure (the shared classifier, lib/errors/network.ts)
 *  as the offline page, a catalogue raise as its code's page, everything
 *  else null (the caller's existing handling — never a fabricated status
 *  page). */
export function statusVariantForCause(cause: unknown): StatusVariant | null {
  if (isAuthRequired(cause)) return '401';
  if (isNetworkFailure(cause)) return 'offline';
  const info = readOrbitError(cause);
  return info ? statusVariantForCode(info.code) : null;
}
