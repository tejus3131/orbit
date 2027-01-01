// PanelBoundary (card #118, tier 1): the per-panel error boundary. One
// thrown error in the chat, the card drawer, a board's columns or a
// query read used to take down the whole route; now it collapses the
// panel it happened in and leaves everything else interactive.
//
// The fallback is a compact inline face: "Couldn't load <label> ·
// Retry · Details", with the error ID and catalogue code under
// Details. Retry re-mounts the panel's subtree — memos re-run and
// settled fetches fire again — and the boundary also heals on its own
// when the failed read lands later (<Errored> semantics). One
// sanitized `$exception` event per caught error, with the SAME error ID
// the Details row shows.
//
// Fault seam: `?fault=<panel>` (with `name` matching the param) makes the
// panel throw right after settle — e2e/unit tests inject failures through
// it. It is statically off in deployed builds (see
// src/lib/errors/dev-fault.ts) and the probe is gated on the same
// constants, so the seam cannot ship.
import { Errored, Show, createSignal, onSettled } from 'solid-js';
import type { ParentProps } from 'solid-js';

import { isAuthRequired } from '../lib/auth-required';
import { injectedFault } from '../lib/errors/dev-fault';
import { readOrbitError } from '../lib/errors/catalogue';
import { isNetworkFailure, OFFLINE_MESSAGE } from '../lib/errors/network';
import { reportClientError } from '../lib/errors/report';
import { afterSessionEnd } from '../lib/next-path';
import { connectivity } from '../lib/offline-state';

/** The human label per panel name — the error sentence's noun. A name
 * without an entry falls back to itself (already-human names like
 * 'search' read fine). */
const LABELS: Record<string, string> = {
  board: 'the board',
  'card-drawer': 'this card',
  chat: 'chat',
  settings: 'settings',
  members: 'members',
  search: 'search results',
  profile: 'your profile',
  notifications: 'notifications',
  team: 'this team',
  decommissioned: 'the decommissioned notice',
  'board-access': 'board access',
  'tag-description': 'the tag description',
  'tag-feed': 'the event feed',
  'tag-create': 'the tag creator',
  'tag-list': 'the tag list',
  'save-status': 'the save status',
  revoke: 'the revoke section',
  'mcp-setup': 'the client setup guide',
  'mcp-tools': 'the tool reference',
  'mcp-error-codes': 'the error codes',
  'sign-in-gate': 'the sign-in prompt',
  consent: 'the consent panel',
  actions: 'the allow/deny actions',
};

export type PanelBoundaryProps = ParentProps & {
  /** The stable panel name — the `panel` telemetry property and the
   * `?fault=` injection key. */
  name: string;
  /** The stable route name — the `route` telemetry property ('board',
   * 'search', 'app', …), never a raw path with ids in it. */
  route: string;
};

/** The fault probe: throws on settle when the URL names this panel.
 * Active in dev and Playwright builds only — elsewhere the gate makes it
 * return null before any browser API is touched. */
function FaultProbe(props: { panel: string }) {
  if (!(import.meta.env.DEV || __E2E_FAULTS__)) return null;
  onSettled(() => {
    if (injectedFault(props.panel)) {
      throw new Error(`ui fault injection: ${props.panel}`);
    }
  });
  return null;
}

/** The compact inline fallback. Mounted once per caught error, so the
 * error ID and the telemetry event are created exactly once per
 * occurrence. */
function PanelError(props: {
  name: string;
  route: string;
  error: () => unknown;
  reset: () => void;
}) {
  const [details, setDetails] = createSignal(false);
  const label = () => LABELS[props.name] ?? props.name;
  const errorId = crypto.randomUUID();
  // The catalogue view of the failure: code + human message, or null for
  // a non-catalogue error (the boundary never shows a raw error.message
  // that the sanitiser would have stripped anyway). A network failure
  // says the one honest sentence instead (the shared classifier).
  const info = () => readOrbitError(props.error());
  const reason = () =>
    // On a working connection it was one answer that went missing.
    isNetworkFailure(props.error()) && connectivity() !== 'online'
      ? OFFLINE_MESSAGE
      : (info()?.message ?? 'Something went wrong.');
  // NOT_FOUND never clears on retry — the row is gone; hide the affordance.
  const retryable = () => info()?.code !== 'NOT_FOUND';
  // Client-only side effects (telemetry, the sign-in redirect) belong
  // after settle: SSR renders the same compact face without a runtime.
  onSettled(() => {
    // The sanitized report (card #122): name, code, route pattern,
    // release and this ID — never the message.
    reportClientError({
      source: 'panel',
      panel: props.name,
      error: props.error(),
      route: props.route,
      errorId,
    });
    // AuthRequired at panel level means the session died mid-screen —
    // the panel cannot recover by re-mounting; send the person to
    // sign-in (which carries `next` back here) instead of an error.
    if (isAuthRequired(props.error())) {
      window.location.assign(afterSessionEnd(window.location.pathname + window.location.search));
    }
  });
  return (
    <div
      role="alert"
      class="m-orb-3 flex flex-col gap-orb-2 rounded-orb-md border border-orb-danger bg-orb-bg-2 px-orb-3 py-orb-2"
    >
      <p class="text-orb-md">
        <span class="orb-broken font-medium text-orb-danger">Couldn’t load {label()}.</span>{' '}
        <span class="text-orb-text-2">{reason()}</span>
      </p>
      <div class="flex items-center gap-orb-4 text-orb-xs">
        <Show when={retryable()}>
          <button
            type="button"
            class="font-medium text-orb-danger underline"
            onClick={() => props.reset()}
          >
            Retry
          </button>
        </Show>
        <button
          type="button"
          class="font-medium text-orb-text-2 underline hover:text-orb-text"
          onClick={() => setDetails((open) => !open)}
        >
          {details() ? 'Hide details' : 'Details'}
        </button>
      </div>
      <Show when={details()}>
        <p class="font-mono text-orb-xs text-orb-text-3">
          Error ID: {errorId}
          <Show when={info()?.code}>{(code) => <> · {code()}</>}</Show>
        </p>
      </Show>
    </div>
  );
}

export function PanelBoundary(props: PanelBoundaryProps) {
  return (
    <Errored
      fallback={(error, reset) => (
        <PanelError name={props.name} route={props.route} error={error} reset={reset} />
      )}
    >
      <FaultProbe panel={props.name} />
      {props.children}
    </Errored>
  );
}
