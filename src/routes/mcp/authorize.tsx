// The MCP consent page — the browser half of the OAuth-style flow
// (card #16). An MCP client that supports OAuth opens this page with
// client_id, redirect_uri, a PKCE S256 challenge, and its state; after
// sign-in the user sees exactly who is asking and what a token means
// before Allow hands back a single-use authorization code.
//
// Split into ../../components/authorize/ (card #137): a panel is its own
// module so the route stays a wiring file (L5 rule 6). This entry keeps
// the request accessors and the allow/deny actions — the pieces beside
// it are a hook (the consent session: sign-in probe + workspace load)
// and render-only panels it composes.
import { Title } from '@solidjs/meta';
import { useLocation, useSearchParams } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { MembershipWatch } from '../../components/MembershipWatch';
import { PanelBoundary } from '../../components/PanelBoundary';
import { AuthorizeActions } from '../../components/authorize/AuthorizeActions';
import {
  allEverythingSelection,
  isLoopbackRedirect,
  redirectHostOf,
  stateParam,
  suggestConnectionName,
  trimmedParam,
} from '../../components/authorize/authorize-request';
import { ConsentCard } from '../../components/authorize/ConsentCard';
import { createAuthorizeSession } from '../../components/authorize/createAuthorizeSession';
import { SignInGate } from '../../components/authorize/SignInGate';
import { approveMcpClient } from '../../lib/mcp-auth';
import { brand } from '../../lib/brand';
import { signInHref } from '../../lib/next-path';

export default function McpAuthorizePage() {
  const [params] = useSearchParams();
  const location = useLocation();
  // Signing in must come back HERE with the full OAuth request intact
  // (client_id, PKCE challenge, state…) or the MCP client's flow is lost.
  const signInUrl = () => signInHref(location.pathname + location.search);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [denied, setDenied] = createSignal(false);
  const [hostConfirm, setHostConfirm] = createSignal('');
  // Non-loopback callbacks are a phishing surface (an attacker can start
  // a flow with their own redirect_uri); the user must TYPE the host to
  // enable Allow. Loopback is exempt (local clients).
  // ── Accessors ─────────────────────────────────────────────────────────────
  // Declared BEFORE the consent hook below: on the SERVER, createEffect
  // runs during render (serverEffect), so an accessor declared after the
  // hook call is still in its temporal dead zone when the hook's effects
  // read it — "ReferenceError: Cannot access 'valid' before
  // initialization", the production 500 on this page. On the client
  // effects run after the body, which is why it only broke server-side.
  const clientId = () => trimmedParam(params.client_id);
  const redirectUri = () => trimmedParam(params.redirect_uri);
  const codeChallenge = () => trimmedParam(params.code_challenge);
  const challengeMethod = () => trimmedParam(params.code_challenge_method ?? 'S256');
  const state = () => stateParam(params.state);
  const redirectHost = () => redirectHostOf(redirectUri());
  const loopback = () => isLoopbackRedirect(redirectUri());
  const suggestName = () => suggestConnectionName(redirectHost(), loopback());

  const valid = () =>
    clientId().length > 0 &&
    redirectUri().length > 0 &&
    codeChallenge().length > 0 &&
    challengeMethod() === 'S256';

  const hostConfirmed = () => loopback() || hostConfirm().trim() === redirectHost();
  const [name, setName] = createSignal('');
  const session = createAuthorizeSession({ valid });

  const allow = async () => {
    if (busy() || !valid() || !hostConfirmed()) return;
    setBusy(true);
    setError(null);
    try {
      const { redirectTo } = await approveMcpClient({
        connectionName: name().trim() || suggestName(),
        clientId: clientId(),
        redirectUri: redirectUri(),
        codeChallenge: codeChallenge(),
        challengeMethod: challengeMethod(),
        state: state(),
        permissions: session.grantAll()
          ? allEverythingSelection(Object.keys(session.permissions().workspaces))
          : session.permissions(),
      });
      window.location.href = redirectTo;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  const deny = () => {
    setDenied(true);
    // No code is ever minted: the client's own timeout handles a denied
    // request. (OAuth spec allows error=access_denied on the callback,
    // but only when we can trust the redirect target — an explicit code
    // mint is safer than honoring arbitrary redirect_uri's with errors.)
    // The tab then goes back to the app — to the page the user came from
    // when this tab has app history (VS Code opens a fresh one, so
    // usually the dashboard).
    setTimeout(() => {
      if (window.history.length > 1 && document.referrer.startsWith(window.location.origin)) {
        window.history.back();
      } else {
        window.location.href = '/home';
      }
    }, 1200);
  };

  return (
    <main class="mx-auto max-w-xl px-4 py-10">
      <MembershipWatch />
      <Title>Authorize agent — {brand.name}</Title>
      <p class="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
        Connect your AI agent
      </p>
      <h1 class="mt-1 text-2xl font-bold tracking-tight">
        <span class="font-mono">{clientId() || 'Unknown client'}</span> wants access
      </h1>

      {/* Per-panel error boundaries (card #118): a thrown error in one
          panel collapses only that panel, not the whole consent page. */}
      <PanelBoundary name="sign-in-gate" route="authorize">
        <SignInGate valid={valid()} signedIn={session.signedIn()} signInUrl={signInUrl()} />
      </PanelBoundary>
      <Show
        when={valid() && session.signedIn() === true}
        fallback={
          <p
            role="alert"
            class="mt-6 rounded-xl bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
          >
            This authorization request is incomplete or invalid. Ask the client to restart the
            connection.
          </p>
        }
      >
        <PanelBoundary name="consent" route="authorize">
          <ConsentCard
            callbackHost={redirectHost()}
            connectionName={name()}
            suggestedName={suggestName()}
            onNameInput={setName}
            grantAll={session.grantAll()}
            onGrantAll={session.setGrantAll}
            permissions={session.permissions()}
            workspaces={session.workspaces()}
            onPermissionsChange={session.setPermissions}
          />
        </PanelBoundary>
        <PanelBoundary name="actions" route="authorize">
          <AuthorizeActions
            callbackHost={redirectHost()}
            loopback={loopback()}
            confirmValue={hostConfirm()}
            onConfirmInput={setHostConfirm}
            error={error()}
            signInUrl={signInUrl()}
            denied={denied()}
            busy={busy()}
            hostConfirmed={hostConfirmed()}
            onAllow={() => void allow()}
            onDeny={deny}
          />
        </PanelBoundary>
      </Show>

      <p class="mt-8 text-xs text-neutral-400">
        {brand.name} authorizes MCP clients with the OAuth flow (PKCE S256): the code this page
        issues only works once, and the token it becomes is stored hashed, exactly like a personal
        access token.
      </p>
    </main>
  );
}
