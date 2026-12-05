// Ruleset drift tripwire (#304) — run daily by
// .github/workflows/ruleset-drift.yml. Asserts the settings the hotfix
// system depends on against EXPECTED_* env, and cross-asserts the
// required-check NAMES against the workflow files in the checkout: a
// renamed gate leaves the ruleset green while every PR blocks at
// "Expected" — the tripwire's whole job is making that loud.
//
// Error classification (hotfix.md → "the morning after"):
//   INFRA — GitHub API 403/5xx after retries. Loud failure, but NOT
//           drift; never change settings in response to it.
//   DRIFT — a real difference from EXPECTED_*.
// Both exit 1 — the annotation title tells them apart.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

// --- exported for the unit test -------------------------------------------

/** The check names a workflow file reports, by job id + explicit name:. */
export function checkNamesFromWorkflow(content) {
  const names = new Set();
  const lines = content.split('\n');
  let inJobs = false;
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) inJobs = true;
    if (!inJobs) continue;
    const job = line.match(/^  ([a-z0-9_-]+):\s*$/); // exactly two spaces: a job id
    if (job) names.add(job[1]);
    // job level only: a step's `- name:` is 6-space indented; a job's
    // name: is exactly 4 — matching step names would make the
    // cross-assert a weaker superset check
    const named = line.match(/^ {4}name:\s*(\S+)\s*$/);
    if (named) names.add(named[1]);
  }
  return names;
}

// ---------------------------------------------------------------------------

async function apiGet(url, token, attempt = 1) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (res.ok) return res.json();
  if ((res.status === 403 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, attempt * 5000));
    return apiGet(url, token, attempt + 1);
  }
  const err = new Error(`API ${res.status} on ${url}`);
  err.infra = res.status === 403 || res.status >= 500;
  throw err;
}

function fail(kind, msg) {
  console.error(`::error title=ruleset-drift ${kind}::${msg}`);
  process.exit(1);
}

async function main() {
  const {
    GH_TOKEN,
    GH_REPO,
    EXPECTED_REQUIRED_ON_MAIN,
    EXPECTED_REQUIRED_ON_PREVIEW,
    EXPECTED_BYPASS_ON_MAIN,
  } = process.env;
  const api = (p) => apiGet(`https://api.github.com/repos/${GH_REPO}${p}`, GH_TOKEN);
  const expectedMain = EXPECTED_REQUIRED_ON_MAIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const expectedPreview = EXPECTED_REQUIRED_ON_PREVIEW.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const expectedBypass = EXPECTED_BYPASS_ON_MAIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  // 1. Rulesets: the required checks + the bypass list.
  let sets;
  try {
    sets = await api('/rulesets?per_page=100');
    if (!Array.isArray(sets) || sets.length === 0)
      throw new Error('no rulesets visible — is the token right?');
  } catch (e) {
    fail(e.infra ? 'INFRA' : 'DRIFT', `could not list rulesets: ${e.message}`);
  }
  const byName = Object.fromEntries(sets.map((s) => [s.name, s]));
  const mainSet = byName['Protect main'];
  const previewSet = byName['Protect preview'];
  if (!mainSet)
    fail(
      'DRIFT',
      'the "Protect main" ruleset is GONE — every main protection (PR-only, required checks, the hotfix gate) with it. Restore it from docs/runbooks/ci-cd.md.',
    );
  if (!previewSet)
    fail('DRIFT', 'the "Protect preview" ruleset is GONE. Restore it from docs/runbooks/ci-cd.md.');
  const detailed = {};
  for (const s of [mainSet, previewSet]) detailed[s.name] = await api(`/rulesets/${s.id}`);

  for (const [name, set, expected] of [
    ['Protect main', detailed['Protect main'], expectedMain],
    ['Protect preview', detailed['Protect preview'], expectedPreview],
  ]) {
    const rsc = set.rules.find((r) => r.type === 'required_status_checks');
    const required = new Set((rsc?.parameters?.required_status_checks ?? []).map((c) => c.context));
    const missing = expected.filter((c) => !required.has(c));
    const extra = [...required].filter(
      (c) =>
        !expected.includes(c) &&
        ![
          'classify',
          'lint',
          'format',
          'knip',
          'client',
          'server',
          'functions',
          'migration-guard',
        ].includes(c),
    );
    if (missing.length > 0)
      fail(
        'DRIFT',
        `"${name}" no longer requires ${missing.join(', ')} (expected: ${expected.join(', ')}) — a red hotfix could merge without it. Restore the required check.`,
      );
    if (extra.length > 0)
      fail(
        'DRIFT',
        `"${name}" requires ${extra.join(', ')}, which the EXPECTED_* list does not know — either the tripwire is stale (update it in the same edit as the ruleset change) or the ruleset was edited without review.`,
      );
  }

  // The REST bypass_actors payload carries actor_id/actor_type (no
  // login), so resolve each EXPECTED login to its numeric id and
  // compare ids — name-shaped and id-shaped payloads both work.
  const expectedBypassIds = new Set();
  for (const login of expectedBypass) {
    let u;
    try {
      // absolute: /users is not repo-relative
      u = await apiGet(`https://api.github.com/users/${login}`, GH_TOKEN);
    } catch {
      u = null; // 404 = the login does not resolve (DRIFT, not INFRA)
    }
    if (!u)
      fail(
        'DRIFT',
        `expected bypass actor @${login} does not resolve — update the tripwire's EXPECTED_BYPASS_ON_MAIN in the same edit as the ruleset change.`,
      );
    expectedBypassIds.add(String(u.id));
  }
  // The REST API returns bypass_actors ONLY to callers with write
  // access to the ruleset — a read token (this job, by design) gets a
  // response with the field ABSENT. Absence is UNKNOWN, not EMPTY: the
  // pre-flip state happens to expect [], but post-flip a missing field
  // must not read as drift (chronic false DRIFT = alarm fatigue).
  const bypass = detailed['Protect main'].bypass_actors;
  if (!Array.isArray(bypass)) {
    console.error(
      '::warning::bypass_actors is not visible to this token (the API returns it only to write-access callers). The bypass-list assert is SKIPPED this run — verify it by hand (Settings → Rules → Protect main) or run this workflow from a write-capable context.',
    );
  }
  if (Array.isArray(bypass)) {
    const bypassIds = bypass.map((a) => String(a.actor_id ?? a.actor?.id ?? a.actor?.login ?? '?'));
    const bypassMatches =
      bypassIds.length === expectedBypassIds.size &&
      [...expectedBypassIds].every((id) => bypassIds.includes(id));
    if (!bypassMatches) {
      fail(
        'DRIFT',
        `"Protect main" bypass list is [${bypass.map((a) => `${a.actor_type}:${a.actor_id}`).join(', ') || 'EMPTY'}] but the docs say exactly [${expectedBypass.join(', ')}]. The bypass actor is the 2am escape hatch (hotfix.md) — an EMPTY list just blocks hotfix PRs; an unexpected entry is a merged-away authorization boundary.`,
      );
    }
    // `pull_request` mode permits --admin merges but NOT direct
    // pushes to main; `always` opens the direct-push hole the
    // runbook's blast-radius section rules out.
    const badMode = bypass.filter((a) => a.bypass_mode !== 'pull_request');
    if (badMode.length > 0) {
      fail(
        'DRIFT',
        `"Protect main" bypass actor(s) [${badMode.map((a) => `${a.actor_type}:${a.actor_id} (${a.bypass_mode ?? 'always-default'})`).join(', ')}] are not bypass_mode: pull_request — an always-mode actor also permits direct pushes to main. Restore pull_request mode (hotfix.md → blast radius).`,
      );
    }
  }

  // 2. Production environment: reviewers + branch policy still set.
  let envProd;
  try {
    envProd = await api('/environments/production');
  } catch (e) {
    fail(e.infra ? 'INFRA' : 'DRIFT', `could not read the production environment: ${e.message}`);
  }
  const reviewers = envProd.protection_rules?.find((r) => r.type === 'required_reviewers');
  if (!reviewers || (reviewers.reviewers ?? []).length === 0) {
    fail(
      'DRIFT',
      "the production environment has NO required reviewers — deploys no longer need the human approval click. This is the hotfix system's true boundary; restore it (Settings → Environments → production).",
    );
  }
  if (envProd.can_admins_bypass !== false) {
    fail(
      'DRIFT',
      'the production environment allows admins to bypass — the approval click is no longer guaranteed. Set can_admins_bypass back to false.',
    );
  }
  if (!envProd.protection_rules?.some((r) => r.type === 'branch_policy')) {
    fail(
      'DRIFT',
      'the production environment lost its deployment branch policy — deploys could target a ref other than main. Restore it.',
    );
  }

  // 3. Cross-assert: every expected check NAME is still a name a
  //    workflow can actually report. A renamed gate = every PR stuck at
  //    "Expected" with the ruleset green.
  const workflowChecks = checkNamesFromWorkflow(
    readFileSync('.github/workflows/e2e-full.yml', 'utf8'),
  );
  for (const f of ['pr-intel.yml']) {
    for (const n of checkNamesFromWorkflow(readFileSync(`.github/workflows/${f}`, 'utf8')))
      workflowChecks.add(n);
  }
  const unreportable = [...expectedMain, ...expectedPreview].filter((c) => !workflowChecks.has(c));
  if (unreportable.length > 0) {
    fail(
      'DRIFT',
      `${unreportable.join(', ')} is required by a ruleset but no workflow on main reports a check with that name — every PR will block at "Expected" forever. Either the workflow was renamed (update the ruleset) or this list is stale.`,
    );
  }

  console.log(
    `ruleset-drift: ok — main requires [${expectedMain.join(', ')}], preview [${expectedPreview.join(', ')}], bypass [${
      Array.isArray(bypass)
        ? bypass.map((a) => `${a.actor_type}:${a.actor_id}`).join(', ') || 'EMPTY'
        : 'not visible to this token'
    }], production gated, all names reportable.`,
  );
}

if (isDirect) await main();
