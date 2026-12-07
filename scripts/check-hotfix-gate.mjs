// The hotfix gate (#304) — CI check for every PR targeting `main`.
// GitHub settings cannot express "only a codeowner may merge to main"
// on a personal repo (self-approval is blocked, merge queues are
// org-only), so the codeowner-only rule is enforced HERE, in CI.
//
// The check is fail-closed with three labeled surfaces so 2am-you can
// tell a deliberate block from a transient one (hotfix.md → "Expected
// bypasses"):
//   VIOLATION    — a real authorization failure. Deliberate; bypassing
//                  it is a judgment call, not a workaround.
//   INCONCLUSIVE — the gate could not decide (API 403/5xx after
//                  retries, a commit whose author and committer both
//                  resolve to no login). Retry once; if it persists,
//                  the annotation names exactly what to bypass.
//
// Everything arrives via env vars + argv (the workflow passes event
// context and a checked-out git repo; the GITHUB_TOKEN is the PR run's
// read-only built-in — ADR-15: no stored secrets, and login resolution
// MUST use it: anonymous REST shares a 60/hr per-IP pool on hosted
// runners and would spuriously hard-fail the gate).
//
// The CODEOWNERS grammar lives here (last-match-wins, comments,
// `\ `-escaped spaces) — the second grammar the repo owns, unit tested
// like the title grammar (scripts/commit-conventions.mjs).

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Unit tests import the grammar above; the main() below must only run
// when the script is executed, not imported.
const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

// ---------------------------------------------------------------------------
// CODEOWNERS parsing — exported for the unit test.
// ---------------------------------------------------------------------------

/**
 * Parse CODEOWNERS content into an ordered rule list. Throws on
 * unparseable input (the caller fails closed); an empty owner set is
 * returned as `[]` and ALSO fails closed upstream — an authorization
 * source that authorizes nobody is a broken source.
 */
export function parseCodeowners(content) {
  if (typeof content !== 'string') throw new Error('CODEOWNERS is not text');
  const rules = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const n = i + 1;
    const hash = findUnescapedHash(line);
    if (hash !== -1) line = line.slice(0, hash);
    line = line.replace(/\s+$/, '');
    if (!line) continue;
    // Unescape `\ ` (escaped spaces in paths) before tokenizing.
    const tokens = tokenize(line);
    if (tokens.length < 2) {
      throw new Error(
        `line ${n}: a rule needs a pattern and at least one owner — got "${line.trim()}"`,
      );
    }
    const [pattern, ...rawOwners] = tokens;
    const owners = rawOwners.map((o) => {
      if (o.startsWith('@')) return { login: o.slice(1), kind: 'user' };
      if (o.includes('/') && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(o))
        return { team: o, kind: 'team' };
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o)) return { email: o, kind: 'email' };
      throw new Error(`line ${n}: unrecognizable owner "${o}"`);
    });
    rules.push({ pattern, owners, line: n });
  }
  return rules;
}

function findUnescapedHash(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\')
      i++; // skip the escaped char
    else if (line[i] === '#') return i;
  }
  return -1;
}

function tokenize(line) {
  const out = [];
  let cur = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && line[i + 1] === ' ') {
      cur += ' ';
      i++;
    } else if (/\s/.test(c)) {
      if (cur) out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * Does a CODEOWNERS pattern match a path? Subset sufficient for the
 * repo's grammar: `**` (any segments), `*` (within one segment),
 * trailing-slash directories, exact files. Patterns are anchored at
 * the root unless they contain a `/` anywhere but the end (CODEOWNERS
 * matches basename in that case) — implemented per the CODEOWNERS spec.
 */
export function patternMatches(pattern, path) {
  const dirPattern = pattern.endsWith('/');
  // Anchoring per gitignore semantics (which CODEOWNERS follows): a
  // separator at the beginning or MIDDLE anchors; a TRAILING separator
  // does NOT (`docs/` owns any directory named docs anywhere — GitHub's
  // own example: `apps/ @octocat`).
  const anchored = (dirPattern ? pattern.slice(0, -1) : pattern).includes('/');
  const p = (dirPattern ? pattern.slice(0, -1) : pattern).replace(/^\//, ''); // CODEOWNERS patterns are rooted; repo paths are not
  const regex = globToRegex(p, anchored, dirPattern);
  return regex.test(path);
}

function globToRegex(glob, anchored, dirPattern) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**` spans separators; a leading or trailing `/` before/after
        // it is optional in the match.
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const prefix = anchored ? '^' : '^(.*/)?';
  const suffix = dirPattern ? '(/.*)?$' : '(/.*)?$'; // a dir pattern also owns the files under it
  return new RegExp(prefix + re + suffix);
}

/** Resolve the owners of a path — LAST matching rule wins. */
export function ownersForPath(rules, path) {
  let owners = null;
  for (const r of rules) if (patternMatches(r.pattern, path)) owners = r.owners;
  return owners;
}

/** User owners among a rule's owners (teams/emails are noted, not resolved). */
export function userLogins(owners) {
  const logins = new Set();
  const nonUser = [];
  for (const o of owners ?? []) {
    if (o.kind === 'user') logins.add(o.login);
    else nonUser.push(o.team ?? o.email);
  }
  return { logins: [...logins], nonUser };
}

/**
 * The per-path decision core (exported for unit tests — the round-1
 * author-set bug was precisely a regression class this extraction
 * pins): the union of user owners of the changed paths, the files no
 * rule with a resolvable user owner matches, and every non-user owner
 * seen (teams/emails authorize nothing on a personal repo).
 */
export function ownersOfPaths(rules, filenames) {
  const pathOwners = new Set();
  const unowned = [];
  const nonUserOwners = new Set();
  for (const filename of filenames) {
    const owners = ownersForPath(rules, filename);
    const { logins, nonUser } = userLogins(owners ?? []);
    for (const nu of nonUser) nonUserOwners.add(nu);
    for (const l of logins) pathOwners.add(l);
    if (!owners || (logins.length === 0 && nonUser.length > 0)) unowned.push(filename);
  }
  return { pathOwners, unowned, nonUserOwners };
}

/** The release/history-absorption plumbing PR: base==main && head==preview, same repo. */
export function isPlumbingPr(ev) {
  return ev.baseRef === 'main' && ev.headRef === 'preview' && ev.headRepo === ev.repository;
}

// ---------------------------------------------------------------------------
// GitHub API — retried, classified. 403/5xx are INFRA (retry, then
// INCONCLUSIVE); 404 is a real answer (dangling login → VIOLATION).
// ---------------------------------------------------------------------------

async function apiGet(url, token, attempt = 1) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (res.ok) return res.json();
  if (res.status === 404) return { __notFound: true };
  if ((res.status === 403 || res.status >= 500) && attempt < 3) {
    await new Promise((r) => setTimeout(r, attempt * 2000));
    return apiGet(url, token, attempt + 1);
  }
  const err = new Error(`API ${res.status} on ${url}`);
  err.infra = res.status === 403 || res.status >= 500;
  throw err;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

if (!isDirect) {
  // imported by the test — nothing to do
} else {
  await main();
}

async function main() {
  const env = process.env;
  const ev = {
    repository: env.GH_REPOSITORY,
    prNumber: env.PR_NUMBER,
    author: env.PR_AUTHOR,
    baseRef: env.PR_BASE_REF,
    headRef: env.PR_HEAD_REF,
    headRepo: env.PR_HEAD_REPO,
    codeownersFile: env.CODEOWNERS_FILE,
  };
  const token = env.GITHUB_TOKEN;

  if (!token || !ev.repository || !ev.prNumber) {
    console.error('::error::hotfix-gate: missing PR context (token, repository, or PR number)');
    process.exit(1);
  }

  const github = (p) => apiGet(`https://api.github.com${p}`, token);
  const api = (p) => github(`/repos/${ev.repository}${p}`);

  function violation(msg) {
    console.error(`::error title=hotfix-gate VIOLATION::${msg}`);
    process.exit(1);
  }
  function inconclusive(msg) {
    console.error(`::error title=hotfix-gate INCONCLUSIVE::${msg}`);
    process.exit(1);
  }

  try {
    // --- (a) CODEOWNERS at the MERGE BASE, never the head --------------
    // The workflow writes it there from `git show $(git merge-base
    // origin/main HEAD):.github/CODEOWNERS` — a PR that rewrites
    // CODEOWNERS must not authorize itself. Fail closed on anything but
    // a clean parse with a non-empty owner set.
    let codeowners;
    try {
      codeowners = parseCodeowners(readFileSync(ev.codeownersFile, 'utf8'));
    } catch (e) {
      violation(
        `CODEOWNERS at the merge base is missing or unparseable — the gate fails closed. ${e.message}`,
      );
    }
    if (codeowners.length === 0)
      violation(
        'CODEOWNERS at the merge base has no rules — an authorization source that authorizes nobody is broken. Fix it in this PR via the ruleset bypass.',
      );
    const nonUserOwners = new Set();
    for (const r of codeowners)
      for (const o of r.owners) if (o.kind !== 'user') nonUserOwners.add(o.team ?? o.email);
    if (nonUserOwners.size > 0) {
      // Teams/emails are org-features / unresolvable on a personal repo:
      // they authorize nothing here, so they must not be the only owner of
      // a path the gate relies on. Warn loudly; the owner check below
      // fails closed if a path ends up user-less.
      console.error(
        `::warning::CODEOWNERS carries non-user owners (${[...nonUserOwners].join(', ')}) — teams and emails authorize nothing on a personal repo; user @logins are what this gate resolves.`,
      );
    }

    // --- changed files -------------------------------------------------
    // The pagination cap can never prove completeness: the files endpoint
    // itself stops at 3000, so a >3000-file PR fills every page with no
    // short-page signal and `out.length > cap` is unreachable. GitHub's
    // own count (`changed_files` on the PR object) is the honest source.
    const prObj = await api(`/pulls/${ev.prNumber}`);
    const { files, truncated } = await paginate(`/pulls/${ev.prNumber}/files`, 100, 3000);
    if (truncated || prObj.changed_files > files.length)
      inconclusive(
        'the PR changes more than 3000 files — the gate cannot review it; split the PR or bypass deliberately.',
      );

    const plumbing = isPlumbingPr(ev);

    // --- (d) tamper tripwire --------------------------------------------
    // Exempt the plumbing PR: preview's pipeline already gated its
    // workflow edits, and the release train must NOT normalize bypass
    // use — that is the discipline hotfix.md builds.
    const workflowEdits = files
      .map((f) => f.filename)
      // case-insensitive: only the lowercase path executes today, but
      // the compare is free hardening against a future divergence
      .filter((p) => p.toLowerCase().startsWith('.github/workflows/'));
    if (workflowEdits.length > 0 && !plumbing) {
      violation(
        `this PR modifies ${workflowEdits.join(', ')} — workflow changes can never self-authorize (the head copy of a workflow is what executes). Land it via the ruleset bypass so the change is conspicuous, per hotfix.md.`,
      );
    }
    // CODEOWNERS edits: the diff-level hole is closed by base-sha parsing;
    // this is the conscious-change annotation.
    if (files.some((f) => f.filename === '.github/CODEOWNERS')) {
      console.error(
        '::warning::this PR edits .github/CODEOWNERS — evaluated at the BASE sha, so this edit changes what future PRs may do, not this one. Conspicuous by design.',
      );
    }

    // --- (b) PR author is an owner of every changed path ----------------
    const decision = ownersOfPaths(
      codeowners,
      files.map((f) => f.filename),
    );
    for (const nu of decision.nonUserOwners) nonUserOwners.add(nu);
    const unowned = decision.unowned;
    const pathOwners = decision.pathOwners;
    if (unowned.length > 0) {
      violation(
        `no CODEOWNERS rule with a resolvable user owner matches: ${unowned.slice(0, 10).join(', ')}${unowned.length > 10 ? ' …' : ''}. Add a rule (in a separate PR) or bypass deliberately.`,
      );
    }

    // Resolve every user login once (account renames dangle → hard fail).
    const allLogins = new Set(
      codeowners.flatMap((r) => r.owners.filter((o) => o.kind === 'user').map((o) => o.login)),
    );
    const dangling = [];
    for (const login of allLogins) {
      // /users is not repo-scoped: under /repos it 404s for every login.
      const u = await github(`/users/${login}`);
      if (u.__notFound) dangling.push(login);
    }
    if (dangling.length > 0) {
      violation(
        `CODEOWNERS names ${dangling.join(', ')} which does not resolve (renamed or deleted account?) — the gate fails closed rather than treat the owner as absent. Fix CODEOWNERS in a separate PR.`,
      );
    }

    if (!pathOwners.has(ev.author)) {
      violation(
        `PR author @${ev.author} is not a CODEOWNERS owner of the changed paths (owners of these paths: ${[...pathOwners].join(', ') || 'none'}). Fork PRs from non-owners cannot merge to main.`,
      );
    }

    // --- (c) every commit is owner-authored (plumbing PR exempt) --------
    // The release PR carries preview's whole merged history — Dependabot
    // squash commits included — so the per-commit check applies to every
    // PR EXCEPT the protected-branch plumbing PR (same structural
    // predicate as scripts/check-pr-title.mjs; conditions a/b/d above
    // still apply to it).
    if (plumbing) {
      console.log(
        'hotfix-gate: plumbing PR (preview → main) — per-commit authorship and workflow-tripwire checks skipped (preview gated them); conditions a/b applied.',
      );
    } else {
      const commits = await paginate(`/pulls/${ev.prNumber}/commits`, 100, 3000);
      const bad = [];
      for (const c of commits) {
        const a = c.author?.login;
        const cm = c.committer?.login;
        if (!a && !cm)
          bad.push(
            `${c.sha.slice(0, 7)} (author email: ${c.commit.author.email} — no linked GitHub account)`,
          );
        else if (!allLogins.has(a) && !allLogins.has(cm))
          bad.push(`${c.sha.slice(0, 7)} by ${a ?? cm}`);
      }
      if (bad.length > 0) {
        const unlinked = bad.filter((b) => b.includes('no linked'));
        const foreign = bad.filter((b) => !b.includes('no linked'));
        if (foreign.length > 0)
          violation(
            `commits authored by users outside CODEOWNERS: ${foreign.join('; ')}. Pushed-to-branch injection carries no authorization here. (The PR-author check is per-path; this per-commit check is against the file's full owner set — the stricter of the two governs.)`,
          );
        if (unlinked.length > 0)
          inconclusive(
            `commits whose author and committer both resolve to no login: ${unlinked.join('; ')}. Link the email to an account, push a commit that fixes attribution, or bypass deliberately.`,
          );
      }
    }

    console.log(
      `hotfix-gate: ok — author @${ev.author} is an owner; ${files.length} file(s) owned; no workflow edits; commits owner-authored.`,
    );
  } catch (e) {
    if (e.infra)
      inconclusive(
        `GitHub API unavailable after retries (${e.message}) — retry this check; if it persists, bypass deliberately per hotfix.md.`,
      );
    console.error(`::error title=hotfix-gate VIOLATION::${e.message}`);
    process.exit(1);
  }

  async function paginate(path, per, cap) {
    const out = [];
    let truncated = false;
    for (let page = 1; page <= Math.ceil(cap / per); page++) {
      const chunk = await api(
        `${path}${path.includes('?') ? '&' : '?'}per_page=${per}&page=${page}`,
      );
      out.push(...chunk);
      if (chunk.length < per) break;
      if (out.length > cap) {
        truncated = true;
        break;
      }
    }
    if (path.includes('/files')) return { files: out, truncated };
    return out;
  }
}
