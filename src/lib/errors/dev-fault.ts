// The fault injection seam (card #118): `?fault=<panel>` makes one panel
// throw on its next settle, so a boundary test can prove the OTHER panels
// stay interactive. It exists to be impossible in production: both
// `import.meta.env.DEV` and `__E2E_FAULTS__` (vite.config.ts) are
// build-time constants, `false` in every deployed build, so the check
// below short-circuits for every panel on every call. Only the Playwright
// build sets E2E_FAULTS, because CI runs journeys against a built app.
// dev-fault.test.ts pins the production behavior with the env stubbed
// to the production value.
import { isServer } from '@solidjs/web';

/** True when the URL asks this panel to fail (seam-enabled builds only). */
export function injectedFault(panel: string): boolean {
  // Written inline, not behind a helper: the bundler only drops the seam
  // from a deployed build when it can fold the constants where they're used.
  if (isServer || !(import.meta.env.DEV || __E2E_FAULTS__)) return false;
  try {
    const fault = new URLSearchParams(window.location.search).get('fault');
    return fault === panel;
  } catch {
    // no DOM (a non-browser client runtime) — nothing to inject
    return false;
  }
}
