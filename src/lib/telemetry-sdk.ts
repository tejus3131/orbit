// posthog-js and how Orbit sets it up: what may leave the browser, and what an
// answer about tracking changes (ADR-0038). Loaded with the SDK, after the
// page is up, so it weighs nothing on a first load (telemetry.ts).
import { env } from 'virtual:solid-env/client';
import posthog from 'posthog-js';

import { routeNameOf } from './route-name';
import { startRealtimeHealth } from './rt/health';
import type { TelemetryRuntime } from './telemetry';
import { cleanAddresses, cleanUrl } from './telemetry-urls';
import type { TrackingChoice } from './tracking-choice';

/** On every event, also those posthog-js sends in the middle of a change of
 *  consent, when it has forgotten what was registered. */
const buildProperties = () => ({
  app_environment: env.VITE_APP_ENV ?? 'local',
  // The deploy's release tag (preview-rN / release-rN — the same
  // label GitHub releases use, docs/runbooks/ci-cd.md): the dashboard
  // slices p50/p95 by it to attribute a shift to a deploy. Absent
  // (local dev, PR builds) → null; local dev sends nothing anyway.
  release: env.VITE_RELEASE ?? null,
});

/** Where the app was when something happened. The board and card come from the
 *  address, which every event carries already: as properties they can be
 *  grouped and filtered. */
export const placeProperties = (path = window.location.pathname) => ({
  route: routeNameOf(path),
  board_id: /\/b\/([0-9a-f-]{36})/i.exec(path)?.[1] ?? null,
  online: navigator.onLine,
  installed: window.matchMedia?.('(display-mode: standalone)').matches ?? false,
});

/** The consent calls of posthog-js, beside the surface the app uses. */
export type ConsentSdk = TelemetryRuntime & {
  opt_in_capturing(): void;
  opt_out_capturing(): void;
  has_opted_in_capturing(): boolean;
};
type ConsentingRuntime = TelemetryRuntime & { setChoice(choice: TrackingChoice | null): void };

/** posthog-js forgets who is signed in and what was registered whenever it
 *  changes mode, and forgets the consent itself on a sign-out. This keeps all
 *  three, so a yes counts from the moment it is given. */
export function consentingRuntime(
  posthog: ConsentSdk,
  stored: TrackingChoice | null,
): ConsentingRuntime {
  let choice = stored;
  let userId: string | null = null;
  let person: { name: string } | undefined;
  let flagProperties: Record<string, string> | null = null;
  const registered: Record<string, unknown> = {};
  const apply = () => {
    if (choice === 'on') {
      if (!posthog.has_opted_in_capturing()) posthog.opt_in_capturing();
    } else if (posthog.has_opted_in_capturing()) {
      posthog.opt_out_capturing();
    }
    posthog.register(registered);
    if (choice === 'on' && userId) posthog.identify(userId, person);
    if (flagProperties) posthog.setPersonPropertiesForFlags(flagProperties);
  };
  apply();
  return {
    setChoice: (next) => {
      choice = next;
      apply();
    },
    // Without a yes the account's id and name stay out of analytics.
    identify: (id, about) => {
      userId = id;
      person = about;
      if (choice === 'on') posthog.identify(id, about);
    },
    reset: () => {
      userId = null;
      person = undefined;
      flagProperties = null;
      posthog.reset();
      apply();
    },
    setPersonPropertiesForFlags: (properties) => {
      flagProperties = properties;
      posthog.setPersonPropertiesForFlags(properties);
    },
    resetPersonPropertiesForFlags: () => {
      flagProperties = null;
      posthog.resetPersonPropertiesForFlags();
    },
    reloadFeatureFlags: () => posthog.reloadFeatureFlags(),
    capture: (event, properties) => posthog.capture(event, properties),
    register: (properties) => {
      Object.assign(registered, properties);
      posthog.register(properties);
    },
  };
}

/** Start posthog-js under the answer this browser holds. The caller passes it
 *  in: importing the signal here splits Solid out of the first load's chunk. */
export function startSdk(key: string, stored: TrackingChoice | null): ConsentingRuntime {
  posthog.init(key, {
    // Our own origin under /ingest — the worker's allowlisted proxy
    // forwards to PostHog (docs/runbooks/posthog.md), past the ad-blocker
    // lists that match *.posthog.com. posthog-js appends its
    // endpoint paths directly to api_host, so the /ingest prefix
    // must be part of the host itself.
    api_host: `${window.location.origin}/ingest`,
    // Until someone says yes, events are counted without cookies, an id or
    // a recording. After a yes (applyChoice) the visit is linked to the
    // account and recorded (ADR-0038, and the privacy policy says so).
    cookieless_mode: 'on_reject',
    opt_out_capturing_by_default: true,
    // Page speed, the timing of each request, and where people click.
    capture_performance: { web_vitals: true, network_timing: true },
    capture_heatmaps: true,
    // Lets a server log line and trace name the session they belong to.
    tracing_headers: [window.location.hostname],
    // The server resolves every flag (lib/flags), so the browser asks for
    // none. Those requests skip before_send and carry the first address of
    // the visit whole, with its search text or invite link.
    advanced_disable_feature_flags: true,
    before_send: (event) => {
      if (event && event.event !== '$snapshot') {
        // Searches and invite links never leave in an address, and the
        // page's title can be the name of a board or a tag.
        event.properties = {
          ...buildProperties(),
          ...placeProperties(),
          ...cleanAddresses(event.properties),
        };
        delete event.properties.title;
        if (event.$set) event.$set = cleanAddresses(event.$set);
        if (event.$set_once) event.$set_once = cleanAddresses(event.$set_once);
      }
      return event;
    },
    // A SPA: pageviews ride the history API.
    capture_pageview: 'history_change',
    capture_pageleave: true,
    // $exception autocapture is OFF (card #122): the SDK would send
    // the raw exception MESSAGE, which can carry card titles and
    // emails. The sanitized path is ours — $exception events built by
    // hand from the allowlist (the boundary tiers and the unhandled
    // paths, both emitted below in the SDK's ErrorTracking shape minus
    // the message, via lib/errors/report.ts) — and replays stay masked
    // by the config below.
    capture_exceptions: false,
    // Dead clicks are a friction signal; rage clicks ride the same
    // autocapture. Element text and attributes are masked everywhere:
    // the signals are read as RATES per element, never as content.
    capture_dead_clicks: true,
    mask_all_text: true,
    mask_all_element_attributes: true,
    session_recording: {
      // Replays show layout and interaction, never content — masking
      // everything is the only config that is provably complete
      // (names and titles appear on too many surfaces to sweep).
      maskTextSelector: '*',
      maskAllElementAttributes: true,
      maskAllInputs: true,
      recordHeaders: false,
      recordBody: false,
      // Page and request addresses inside a recording, cut the same way.
      maskCapturedNetworkRequestFn: (request) => ({
        ...request,
        name: request.name ? cleanUrl(request.name) : request.name,
        requestHeaders: undefined,
        requestBody: undefined,
        responseHeaders: undefined,
        responseBody: undefined,
      }),
    },
  });
  const runtime = consentingRuntime(posthog as unknown as ConsentSdk, stored);
  startRealtimeHealth((properties) => runtime.capture('realtime_health', properties));
  return runtime;
}
