// The dev-only fault injection seam (card #118): `?fault=<panel>` makes
// one panel throw on its next settle, so a boundary test can prove the
// OTHER panels stay interactive. It exists to be impossible in
// production: `import.meta.env.DEV` is a Vite build-time constant —
// statically replaced with `false` in a production build — so the check
// below short-circuits for every panel on every call, and the probe
// components that read this never even render (see PanelBoundary).
// dev-fault.test.ts pins the production behavior with the env stubbed
// to the production value.
import { isServer } from '@solidjs/web';

/** True when the URL asks this panel to fail (dev builds only). */
export function injectedFault(panel: string): boolean {
  if (isServer || !import.meta.env.DEV) return false;
  try {
    const fault = new URLSearchParams(window.location.search).get('fault');
    return fault === panel;
  } catch {
    // no DOM (a non-browser client runtime) — nothing to inject
    return false;
  }
}
