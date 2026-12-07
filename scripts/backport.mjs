// Backport automation (#304) — runs in .github/workflows/backport.yml
// on every push to main. For each PR merged in the push range it asks
// `git cherry origin/preview <merge-sha>`: `+` patches are in main but
// not preview — the hotfix's diff, stranded. Each stranded patch gets
// a `backport/#N` branch pushed off origin/preview plus an ISSUE
// (never a bot PR: GITHUB_TOKEN events trigger no workflows, so a bot
// PR would wait on required checks forever — hotfix.md explains the
// morning flow: open the PR from the branch, checks run, merge).
//
// Idempotent: an existing remote backport/#N branch or an open issue
// with the `backport` label mentioning "#N" skips the PR. Conflicts
// are an issue too, carrying the conflicted files and commit range —
// `git cherry` patch-id semantics make divergent conflict resolution
// show as "unbackported" on purpose: a fix preview resolved
// DIFFERENTLY must be surfaced, not silently skipped.
//
// Everything runs via the gh CLI (GH_TOKEN) and local git — no stored
// secrets (ADR-15).

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const isDirect = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

// --- exported for the unit test -------------------------------------------

/** Extract `#N` from a PR body/title reference like "backport #304". */
export function referencedPrNumber(text) {
  const m = (text ?? '').match(/#(\d+)/);
  return m ? Number(m[1]) : null;
}

/** Parse `git cherry` output into the stranded (+) patch ids. */
export function strandedPatches(cherryOutput) {
  return cherryOutput
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('+ '))
    .map((l) => l.split(' ')[1]);
}

// ---------------------------------------------------------------------------

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', ...opts }).trim();
}

async function main() {
  const { GH_REPO, BEFORE, AFTER } = process.env;
  if (!GH_REPO || !BEFORE || !AFTER || BEFORE.match(/^0+$/)) {
    console.log('backport: no usable push range (initial push or missing context) — nothing to do');
    return;
  }

  // PRs merged in this push: merge commits whose sha sits in the range.
  const range = `${BEFORE}..${AFTER}`;
  const inRange = new Set(sh('git', ['log', '--format=%H', range]).split('\n').filter(Boolean));
  const merged = JSON.parse(
    sh('gh', [
      'pr',
      'list',
      '--repo',
      GH_REPO,
      '--state',
      'merged',
      '--base',
      'main',
      '--limit',
      '100', // created-desc window: wide enough that a weeks-old hotfix is not silently missed
      '--json',
      'number,title,mergeCommit,url',
    ]),
  );
  const fresh = merged.filter((pr) => inRange.has(pr.mergeCommit.oid));
  if (fresh.length === 0) {
    console.log('backport: no merged PRs in the push range — nothing to do');
    return;
  }

  // Idempotency: remote branches + open backport issues already cover a PR.
  const remoteBranches = new Set(
    sh('git', ['ls-remote', '--heads', 'origin', 'backport/*'])
      .split('\n')
      .map((l) => l.split('refs/heads/')[1])
      .filter(Boolean),
  );
  const openIssues = JSON.parse(
    sh('gh', [
      'issue',
      'list',
      '--repo',
      GH_REPO,
      '--label',
      'backport',
      '--state',
      'open',
      '--json',
      'number,body,title',
      '--limit',
      '50',
    ]),
  );
  const covered = (n) =>
    remoteBranches.has(`backport/${n}`) ||
    openIssues.some((i) => referencedPrNumber(`${i.title} ${i.body}`) === n);

  const label = sh('gh', ['label', 'list', '--repo', GH_REPO, '--json', 'name'])
    .split('\n')
    .join(' ');
  if (!label.includes('"backport"')) {
    sh('gh', [
      'label',
      'create',
      'backport',
      '--repo',
      GH_REPO,
      '--color',
      'd93f0b',
      '--description',
      'Auto-opened by backport.yml: a merged main PR whose patch is missing from preview',
    ]);
  }

  for (const pr of fresh) {
    if (covered(pr.number)) {
      console.log(`backport: #${pr.number} already has a branch or open issue — skipping`);
      continue;
    }
    console.log(`backport: checking #${pr.number} — ${pr.title}`);
    // The limit (^1) keeps the range to the merge's OWN commits —
    // without it, an earlier un-backported hotfix's patches would ride
    // into this PR's branch and issue.
    const stranded = strandedPatches(
      sh('git', ['cherry', 'origin/preview', pr.mergeCommit.oid, `${pr.mergeCommit.oid}^1`]),
    );
    if (stranded.length === 0) {
      console.log(`backport: #${pr.number} already in preview (patch-id match) — nothing to do`);
      continue;
    }

    const branch = `backport/${pr.number}`;
    sh('git', ['switch', '-C', branch, 'origin/preview']);
    let conflicted = [];
    for (const sha of stranded) {
      try {
        sh('git', ['cherry-pick', sha]);
      } catch {
        const status = sh('git', ['status', '--porcelain']);
        conflicted = status
          .split('\n')
          .map((l) => l.slice(3).trim())
          .filter((f) => f);
        sh('git', ['cherry-pick', '--abort']);
        break;
      }
    }

    if (conflicted.length > 0) {
      const body = [
        `The hotfix **#${pr.number}** (${pr.title}) merged to main but its patch conflicts when cherry-picked onto preview.`,
        '',
        `**Conflicted files:** ${conflicted.join(', ')}`,
        '',
        `**Commit range:** \`${stranded[0]}…${stranded[stranded.length - 1]}\``,
        '',
        'Resolve by hand (the conflict may be a divergent fix preview applied differently — surface it, do not force it):',
        `\`\`\`bash`,
        `git switch -c ${branch} origin/preview`,
        `git cherry-pick ${stranded.join(' ')}`,
        '```',
        '',
        `Source PR: ${pr.url}`,
      ].join('\n');
      sh('gh', [
        'issue',
        'create',
        '--repo',
        GH_REPO,
        '--label',
        'backport',
        '--title',
        `backport #${pr.number}: cherry-pick conflicts on preview`,
        '--body',
        body,
      ]);
      console.log(`backport: #${pr.number} CONFLICTS — issue opened (${conflicted.length} files)`);
    } else {
      sh('git', ['push', 'origin', branch]);
      const body = [
        `The hotfix **#${pr.number}** (${pr.title}) merged to main; its patch was **not** on preview, so this automation pushed the cherry-pick to \`${branch}\`.`,
        '',
        '**Next morning (2 minutes):** open a PR from the branch — maintainer-attributed, so every check runs:',
        `\`\`\`bash`,
        `gh pr create --repo ${GH_REPO} --base preview --head ${branch} --title "chore: backport #${pr.number} to preview (#${pr.number})" --body "Backport of #${pr.number} (auto-cherry-picked by backport.yml). Card: #304"`,
        '```',
        '',
        'A bot-opened PR would never run its checks (GITHUB_TOKEN events trigger no workflows) — hence the branch + this issue, not a PR.',
        '',
        `Source PR: ${pr.url}`,
      ].join('\n');
      sh('gh', [
        'issue',
        'create',
        '--repo',
        GH_REPO,
        '--label',
        'backport',
        '--title',
        `backport #${pr.number}: open the PR from \`${branch}\``,
        '--body',
        body,
      ]);
      console.log(`backport: #${pr.number} cherry-picked to ${branch} — issue opened`);
    }
    sh('git', ['switch', '-']);
  }
  console.log('backport: done');
}

if (isDirect) await main();
