// Post-deploy smoke (card #161): probe the origin a deploy just shipped
// to, and fail the job when the app is not actually serving. Runs in
// deploy-preview.yml and deploy-prod.yml AFTER the deploy legs and BEFORE
// the release step, so a red smoke blocks the tag: the run writes no
// preview-rN/release-rN, and the next deploy diffs from the last
// successful tag and re-ships whatever this one stranded (the same
// self-healing property a failed leg already has — docs/runbooks/ci-cd.md
// W2/W3). Checks run WITHOUT signing in; token-based checks are a later
// card (maintainer decision on #161).
//
// Checked surfaces — every marker is a stable contract, not a snapshot:
//   * /_shell, /auth, / and an unknown path — the Worker renders: SSR,
//     the router, the auth guard's signed-out routing, and the catch-all's
//     404. Markers are the pages' <title> values (brand.name via SeoHead;
//     the regex tolerates Solid's data-dh hydration attributes).
//   * /sw.js and /manifest.webmanifest — the asset layer of THIS deploy
//     (the service worker's SHELL_CACHE prefix `orbit-shell-`; the
//     manifest's `start_url: "/open"`, hardcoded in vite-manifest-plugin.ts).
//   * /.well-known/oauth-authorization-server — the app's own RFC 8414
//     document; its authorization/token/registration endpoints exist.
//   * /.well-known/oauth-protected-resource (root and path-inserted form)
//     — proxied to the MCP edge function: proves the function answers
//     AND the proxy path agents configure works.
//   * POST /api/mcp with no token — refused: 401 with the JSON-RPC error
//     code -32001, the wire contract (docs/standards/errors.md). Proves
//     the machine surface refuses unauthenticated calls instead of
//     erroring; the edge function checks the token before any database
//     work, so the probe is read-only.
//
// Cloudflare Access (preview only): the human surfaces sit behind the
// Access gate, so the CF_ACCESS_* service-token pair (the same pair the
// perf nightly rides, W6) is sent on THOSE probes only. The
// /.well-known/* and /api/mcp* probes never carry it: Access bypasses
// those paths on preview, and the MCP proxy forwards request headers
// verbatim to Supabase — the pair must never reach Supabase. No pair in
// the env (prod, local) means plain requests.
//
// Propagation: a probe that fails with a network error, 408/425/429, a
// 5xx, or (on the proxied MCP checks) a 404 is retried until the budget
// ends — deploy cutover, edge-function propagation and Cloudflare 52x
// are transient; a wrong status or a missing marker (a 3xx redirect, a
// 200 where 404 belongs) fails fast instead. The budget bounds the WHOLE
// run, not each check: a fully unreachable origin cannot stretch the
// job. Read-only throughout; response headers and bodies are never
// printed — verdicts carry status codes and marker names only.
//
// Usage: SMOKE_BASE_URL=https://<origin> pnpm check:smoke
// Env:   SMOKE_BASE_URL (required) — the deployed origin.
//        VITE_APP_NAME (optional) — the name this deployment was built with.
//        SMOKE_TIMEOUT_MS (optional, default 180000) — the retry budget.
//        CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET (optional pair) —
//          the preview Access service token, for gated surfaces.
import { appendFileSync, realpathSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const PROBE_TIMEOUT_MS = 15_000;
const RETRY_INTERVAL_MS = 2_000;

/** A `<title>` marker: the pages' titles are stable (brand.name via
 *  SeoHead); `\b[^>]*` tolerates Solid's data-dh hydration attributes,
 *  which differ between runtimes. The literal texts carry no regex
 *  metacharacters. */
const title = (text) => (/** @type {string} */ body) =>
  new RegExp(`<title\\b[^>]*>${text}</title>`).test(body)
    ? null
    : `the <title>${text}</title> marker is missing`;

/** JSON helpers: every JSON surface is parsed, never string-matched, so
 *  whitespace or field order from a runtime change cannot mask a real
 *  answer — and a non-JSON body is itself the failure. */
const jsonMarker = (
  /** @type {string} */ what,
  /** @type {(doc: any) => string | null} */ check,
) => {
  return (/** @type {string} */ body) => {
    let doc;
    try {
      doc = JSON.parse(body);
    } catch {
      return `${what}: the body is not valid JSON`;
    }
    return check(doc);
  };
};

const endsWith = (/** @type {unknown} */ value, /** @type {string} */ suffix) =>
  typeof value === 'string' && value.endsWith(suffix);

/** The RFC 8414 authorization-server metadata (app-served): the OAuth
 *  flow's three endpoints, each recognized by its path suffix so any
 *  origin form (apex, www, a custom domain) passes. */
const authServerMarker = jsonMarker('authorization-server metadata', (doc) => {
  if (!endsWith(doc.authorization_endpoint, '/mcp/authorize'))
    return 'authorization-server metadata: authorization_endpoint is missing or moved';
  if (!endsWith(doc.token_endpoint, '/api/mcp/token'))
    return 'authorization-server metadata: token_endpoint is missing or moved';
  if (!endsWith(doc.registration_endpoint, '/api/mcp/register'))
    return 'authorization-server metadata: registration_endpoint is missing or moved';
  return null;
});

/** The RFC 9728 protected-resource metadata (edge-function-served through
 *  the app's proxy, both URL forms): the resource and its authorization
 *  servers — the document MCP clients fetch to start the OAuth flow. */
const protectedResourceMarker = jsonMarker('protected-resource metadata', (doc) => {
  if (!endsWith(doc.resource, '/api/mcp'))
    return 'protected-resource metadata: resource is missing or moved';
  if (!Array.isArray(doc.authorization_servers) || doc.authorization_servers.length === 0)
    return 'protected-resource metadata: authorization_servers is empty';
  return null;
});

/** A real client's opening JSON-RPC message — what an unauthenticated
 *  caller sends first. The edge function refuses it before parsing it
 *  (auth precedes dispatch), but the probe stays honest about shape. */
const MCP_INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'orbit-post-deploy-smoke', version: '0.0.0' },
  },
});

/** The missing-token refusal: JSON-RPC error code -32001 (the wire
 *  contract; the human message text may change, the code may not). */
const unauthenticatedRefusalMarker = jsonMarker('the MCP refusal', (doc) => {
  if (doc?.error?.code !== -32001)
    return 'the MCP refusal: the JSON-RPC error code is not -32001 (missing-token)';
  return null;
});

/**
 * The probe list. `access: true` sends the CF Access service-token pair
 * when one is configured (preview); `retryOn404` marks the checks whose
 * 404 can be edge-function propagation rather than a missing route.
 */
const APP = process.env.VITE_APP_NAME || 'Orbit';

export const CHECKS = [
  {
    name: 'shell document renders',
    method: 'GET',
    path: '/_shell',
    expect: 200,
    access: true,
    verify: title(APP),
  },
  {
    name: 'sign-in page renders',
    method: 'GET',
    path: '/auth',
    expect: 200,
    access: true,
    verify: title(`Sign in - ${APP}`),
  },
  {
    name: 'public landing page renders',
    method: 'GET',
    path: '/',
    expect: 200,
    access: true,
    verify: title(`${APP} — A shared workspace for people and AI agents`),
  },
  {
    name: 'unknown path is the catch-all 404',
    method: 'GET',
    path: '/_smoke-unknown',
    expect: 404,
    access: true,
    verify: title(`Page not found - ${APP}`),
  },
  {
    name: 'service worker is served',
    method: 'GET',
    path: '/sw.js',
    expect: 200,
    access: true,
    verify: (body) =>
      body.includes('orbit-shell-')
        ? null
        : 'the service worker cache prefix (orbit-shell-) is missing',
  },
  {
    name: 'PWA manifest is served',
    method: 'GET',
    path: '/manifest.webmanifest',
    expect: 200,
    access: true,
    verify: jsonMarker('the manifest', (doc) => {
      if (doc.start_url !== '/open') return 'the manifest: start_url is not "/open"';
      if (typeof doc.name !== 'string' || !doc.name) return 'the manifest: name is missing';
      return null;
    }),
  },
  {
    name: 'OAuth authorization-server metadata answers',
    method: 'GET',
    path: '/.well-known/oauth-authorization-server',
    expect: 200,
    access: false,
    verify: authServerMarker,
  },
  {
    name: 'MCP protected-resource metadata answers (root form)',
    method: 'GET',
    path: '/.well-known/oauth-protected-resource',
    expect: 200,
    access: false,
    retryOn404: true,
    verify: protectedResourceMarker,
  },
  {
    name: 'MCP protected-resource metadata answers (path-inserted form)',
    method: 'GET',
    path: '/.well-known/oauth-protected-resource/api/mcp',
    expect: 200,
    access: false,
    retryOn404: true,
    verify: protectedResourceMarker,
  },
  {
    name: 'unauthenticated MCP call is refused',
    method: 'POST',
    path: '/api/mcp',
    expect: 401,
    access: false,
    retryOn404: true,
    body: MCP_INITIALIZE,
    verify: unauthenticatedRefusalMarker,
  },
];

/** A short diagnosis for the statuses that mean one thing in this
 *  pipeline's context. Facts only — response headers stay unprinted. */
function statusHint(/** @type {number} */ status) {
  if (status >= 300 && status < 400)
    return ' (a redirect: behind Cloudflare Access the service token was refused, or the surface is mis-gated)';
  if (status === 403) return ' (forbidden: the Access service token was refused?)';
  return '';
}

/**
 * Judge one probe result: `ok` when the status matches and the marker
 * verifies; otherwise `retry` says whether propagation might still heal
 * it (network errors, 408/425/429, 5xx, and 404 on the proxied checks).
 */
export function verdictFor(check, /** @type {number | null} */ status, /** @type {string} */ body) {
  if (status === null)
    return { ok: false, retry: true, reason: 'no response (network error or timeout)' };
  if (status !== check.expect) {
    const retry =
      status === 408 ||
      status === 425 ||
      status === 429 ||
      status >= 500 ||
      // `=== true` keeps the expression boolean: a check without the
      // flag would otherwise make `… || undefined` evaluate to undefined.
      (status === 404 && check.retryOn404 === true);
    return {
      ok: false,
      retry,
      reason: `expected ${check.expect}, got ${status}${statusHint(status)}`,
    };
  }
  const marker = check.verify(body);
  if (marker) return { ok: false, retry: false, reason: marker };
  return { ok: true, retry: false, reason: '' };
}

async function probe(
  /** @type {any} */ check,
  /** @type {URL} */ base,
  /** @type {Record<string, string> | null} */ accessHeaders,
) {
  const headers = {};
  if (check.method === 'POST') headers['content-type'] = 'application/json';
  if (check.access && accessHeaders) Object.assign(headers, accessHeaders);
  try {
    const res = await fetch(new URL(check.path, base), {
      method: check.method,
      headers,
      body: check.body,
      redirect: 'manual', // a 3xx is Access's or a misroute's verdict, not a page to follow
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body = await res.text();
    const verdict = verdictFor(check, res.status, body);
    return { ...verdict, status: res.status };
  } catch (/** @type {any} */ err) {
    // The error's message can embed request details; the cause's code
    // (ECONNREFUSED, ENOTFOUND, TimeoutError) is the safe, useful part.
    const code = err?.cause?.code ?? err?.name ?? 'network error';
    return { ok: false, retry: true, reason: `no response (${code})`, status: null };
  }
}

/** GITHUB_STEP_SUMMARY is the deploy run's summary; absent locally. */
function appendSummary(/** @type {string} */ block) {
  const target = process.env.GITHUB_STEP_SUMMARY;
  if (!target) return;
  try {
    appendFileSync(target, `\n${block}\n`);
  } catch {
    // Best-effort: the log lines are the contract, the summary a courtesy.
  }
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const rawBase = process.env.SMOKE_BASE_URL ?? '';
  let base;
  try {
    base = new URL(rawBase);
  } catch {
    console.error('[smoke] SMOKE_BASE_URL is missing or not a URL — pass the deployed origin.');
    process.exit(2);
  }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    console.error('[smoke] SMOKE_BASE_URL must be an http(s) origin.');
    process.exit(2);
  }
  const budgetMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 180_000);
  if (!Number.isFinite(budgetMs) || budgetMs < 1_000) {
    console.error('[smoke] SMOKE_TIMEOUT_MS must be a number of milliseconds ≥ 1000.');
    process.exit(2);
  }
  const accessId = process.env.CF_ACCESS_CLIENT_ID;
  const accessSecret = process.env.CF_ACCESS_CLIENT_SECRET;
  // Both or neither (perf-nightly's rule): a half-pair is a misconfig,
  // and a lone header is not a credential the gate would accept anyway.
  const accessHeaders =
    accessId && accessSecret
      ? { 'cf-access-client-id': accessId, 'cf-access-client-secret': accessSecret }
      : null;

  const startedAt = Date.now();
  const deadline = startedAt + budgetMs;
  const results = [];

  for (const check of CHECKS) {
    const checkStartedAt = Date.now();
    let attempt = 0;
    let last;
    for (;;) {
      attempt += 1;
      last = await probe(check, base, accessHeaders);
      if (last.ok) break;
      if (!last.retry || Date.now() >= deadline) break;
      // Bounded log: the first attempt and then a heartbeat every 15s.
      if (attempt === 1 || attempt % 8 === 0) {
        const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
        console.log(
          `[smoke] ${check.method} ${check.path} — ${last.reason}; retrying (${left}s of budget left)`,
        );
      }
      await sleep(RETRY_INTERVAL_MS);
    }
    const ms = Date.now() - checkStartedAt;
    if (last.ok) {
      console.log(`[smoke] ${check.method} ${check.path} → ${last.status} ✓ (${ms}ms)`);
      results.push({ check, ok: true, ms, reason: `${last.status} in ${ms}ms` });
    } else {
      console.error(
        `[smoke] ${check.method} ${check.path} — FAILED: ${last.reason} (after ${ms}ms)`,
      );
      results.push({ check, ok: false, ms, reason: last.reason });
    }
  }

  const failed = results.filter((r) => !r.ok);
  const totalS = ((Date.now() - startedAt) / 1000).toFixed(1);
  const rows = results
    .map(
      (r) =>
        `| ${r.check.name} | \`${r.check.method} ${r.check.path}\` | ${r.ok ? `✓ ${r.reason}` : `✗ ${r.reason}`} |`,
    )
    .join('\n');
  const table = `| Check | Probe | Result |\n| --- | --- | --- |\n${rows}`;

  if (failed.length === 0) {
    console.log(
      `[smoke] PASSED — ${CHECKS.length} checks green against ${base.origin} in ${totalS}s`,
    );
    appendSummary(
      `### Post-deploy smoke — passed\n\nAll ${CHECKS.length} checks green against \`${base.origin}\` in ${totalS}s.\n\n${table}`,
    );
    return;
  }

  const failures = failed
    .map((r) => `- **${r.check.name}** — \`${r.check.method} ${r.check.path}\`: ${r.reason}`)
    .join('\n');
  console.error('');
  console.error(
    `[smoke] FAILED — ${failed.length} of ${CHECKS.length} checks against ${base.origin}:`,
  );
  for (const r of failed)
    console.error(`[smoke]   - ${r.check.method} ${r.check.path}: ${r.reason}`);
  console.error('[smoke] The deploy legs already shipped, but this run writes no release tag.');
  console.error(
    '[smoke] Recovery: docs/runbooks/rollback.md — §1 find what shipped, §2 revert through a PR, §5 the emergency path.',
  );
  appendSummary(
    `### Post-deploy smoke — FAILED\n\n` +
      `The deploy legs already shipped, but this run writes **no release tag**: the next deploy diffs from the last successful tag and re-ships the change that failed here.\n\n` +
      `Failed checks (of ${CHECKS.length}, against \`${base.origin}\`):\n\n${failures}\n\n` +
      `Recovery: [docs/runbooks/rollback.md](docs/runbooks/rollback.md) — §1 find what shipped, §2 revert through a PR, §5 the emergency path.\n\n` +
      `<details><summary>All checks</summary>\n\n${table}\n\n</details>`,
  );
  process.exit(1);
}

// Run only when invoked as a CLI; the test suite imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
