// The MCP consent page — the browser half of the OAuth-style flow
// (card #16). An MCP client that supports OAuth opens this page with
// client_id, redirect_uri, a PKCE S256 challenge, and its state; after
// sign-in the user sees exactly who is asking and what a token means
// before Allow hands back a single-use authorization code.
//
// Split into ../../components/authorize/ (card #137): a panel is its own
// module so the route stays a wiring file (L5 rule 6). This entry keeps
// the request accessors — the pieces beside it are two hooks (the
// session: sign-in probe + workspace load; the answer: allow or deny and
// what follows) and render-only panels it composes.
import { Title } from '@solidjs/meta';
import { useLocation, useSearchParams } from '@solidjs/router';
import { Show, createSignal } from 'solid-js';

import { MembershipWatch } from '../../components/MembershipWatch';
import { PanelBoundary } from '../../components/PanelBoundary';
import { AuthorizeActions } from '../../components/authorize/AuthorizeActions';
import {
  allEverythingSelection,
  appNameOf,
  isLoopbackRedirect,
  redirectHostOf,
  stateParam,
  suggestConnectionName,
  trimmedParam,
} from '../../components/authorize/authorize-request';
import { ConsentCard } from '../../components/authorize/ConsentCard';
import { ConsentOutcome } from '../../components/authorize/ConsentOutcome';
import { createAuthorizeSession } from '../../components/authorize/createAuthorizeSession';
import { createConsent } from '../../components/authorize/createConsent';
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

  const consent = createConsent({
    request: () => (valid() ? codeChallenge() : ''),
    approve: () =>
      approveMcpClient({
        connectionName: name().trim() || suggestName(),
        clientId: clientId(),
        redirectUri: redirectUri(),
        codeChallenge: codeChallenge(),
        challengeMethod: challengeMethod(),
        state: state(),
        permissions: session.grantAll()
          ? allEverythingSelection(Object.keys(session.permissions().workspaces))
          : session.permissions(),
      }),
  });

  return (
    <main class="mx-auto max-w-xl px-4 py-orb-6 text-orb-text">
      <MembershipWatch />
      <Title>Authorize agent — {brand.name}</Title>
      <Show
        when={!consent.phase()}
        fallback={
          <ConsentOutcome
            phase={consent.phase() ?? 'answered'}
            app={appNameOf(redirectUri())}
            returnTo={consent.returnTo()}
          />
        }
      >
        <p class="text-orb-sm text-orb-text-3">Connect your AI agent</p>
        <h1 class="mt-orb-1 text-orb-xl font-semibold break-words">
          <span class="font-orb-mono">{clientId() || 'Unknown client'}</span> wants access
        </h1>

        {/* Per-panel error boundaries (card #118): a thrown error in one
          panel collapses only that panel, not the whole consent page. */}
        <PanelBoundary name="sign-in-gate" route="authorize">
          <SignInGate valid={valid()} signedIn={session.signedIn()} signInUrl={signInUrl()} />
        </PanelBoundary>
        <Show
          when={valid()}
          fallback={
            <p role="alert" class="mt-orb-4 rounded-orb-md bg-orb-danger-tint p-orb-3 text-orb-md">
              This authorization request is incomplete or invalid. Ask the client to restart the
              connection.
            </p>
          }
        >
          <Show when={session.signedIn() === true}>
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
                error={consent.error()}
                signInUrl={signInUrl()}
                hostConfirmed={hostConfirmed()}
                onAllow={() => {
                  if (hostConfirmed()) void consent.allow();
                }}
                onDeny={consent.deny}
              />
            </PanelBoundary>
          </Show>
        </Show>

        <p class="mt-orb-6 text-orb-sm text-orb-text-3">
          {brand.name} authorizes MCP clients with the OAuth flow (PKCE S256): the code this page
          issues only works once, and the token it becomes is stored hashed, exactly like a personal
          access token.
        </p>
      </Show>
    </main>
  );
}
