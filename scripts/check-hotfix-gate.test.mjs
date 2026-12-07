import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseCodeowners,
  patternMatches,
  ownersForPath,
  ownersOfPaths,
  userLogins,
  isPlumbingPr,
} from './check-hotfix-gate.mjs';

describe('parseCodeowners', () => {
  it('parses the simple owner rule', () => {
    const rules = parseCodeowners('* @tejus3131\n');
    expect(rules).toEqual([
      { pattern: '*', owners: [{ login: 'tejus3131', kind: 'user' }], line: 1 },
    ]);
  });

  it('strips comments and blank lines', () => {
    const rules = parseCodeowners(
      '# Default: the maintainer owns everything\n\n/docs/ @alice # docs only\n',
    );
    expect(rules).toHaveLength(1);
    expect(rules[0].pattern).toBe('/docs/');
  });

  it('tokenizes escaped spaces in patterns', () => {
    const rules = parseCodeowners('my\\ files/ @alice\n');
    expect(rules[0].pattern).toBe('my files/');
  });

  it('keeps a hash inside a path: an unescaped hash starts a comment (fail closed)', () => {
    // `a#b/` → the comment wins, only one token remains → unparseable
    expect(() => parseCodeowners('a#b/ @alice\n')).toThrow();
  });

  it('accepts multiple owners on one line', () => {
    const rules = parseCodeowners('/src/ @alice @bob\n');
    expect(rules[0].owners.map((o) => o.login)).toEqual(['alice', 'bob']);
  });

  it('throws on a rule with no owner (fail closed)', () => {
    expect(() => parseCodeowners('/src/\n')).toThrow(/needs a pattern and at least one owner/);
  });

  it('throws on an unrecognizable owner', () => {
    expect(() => parseCodeowners('/src/ alice\n')).toThrow(/unrecognizable owner/);
  });

  it('classifies team and email owners as non-user', () => {
    const rules = parseCodeowners('/src/ some-org/some-team dev@example.com @alice\n');
    const { logins, nonUser } = userLogins(rules[0].owners);
    expect(logins).toEqual(['alice']);
    expect(nonUser).toEqual(['some-org/some-team', 'dev@example.com']);
  });

  it('an empty file parses to zero rules (caller fails closed)', () => {
    expect(parseCodeowners('# only a comment\n')).toEqual([]);
  });
});

describe('patternMatches', () => {
  it('`*` matches everything', () => {
    expect(patternMatches('*', 'src/lib/cache.ts')).toBe(true);
    expect(patternMatches('*', '.github/workflows/quality.yml')).toBe(true);
  });

  it('a root-anchored directory pattern owns its subtree', () => {
    expect(patternMatches('/docs/', 'docs/runbooks/ci-cd.md')).toBe(true);
    expect(patternMatches('/docs/', 'src/lib/cache.ts')).toBe(false);
  });

  it('a mid-segment star matches within one segment only', () => {
    expect(patternMatches('/src/*.ts', 'src/app.ts')).toBe(true);
    expect(patternMatches('/src/*.ts', 'src/lib/app.ts')).toBe(false);
  });

  it('directory patterns: a trailing slash does NOT anchor (gitignore/GitHub semantics — apps/ owns any dir named apps anywhere); a leading or middle slash anchors', () => {
    expect(patternMatches('/docs/', 'docs/runbooks/ci-cd.md')).toBe(true);
    expect(patternMatches('/docs/', 'src/docs/readme.md')).toBe(false); // `/docs/` is rooted
    expect(patternMatches('docs/', 'src/docs/readme.md')).toBe(true); // trailing slash: NOT anchored (GitHub: `apps/ @octocat`)
    expect(patternMatches('/docs', 'src/docs/readme.md')).toBe(false); // leading slash anchors
    expect(patternMatches('docs', 'src/docs/readme.md')).toBe(true); // slash-less → the basename, dir included, anywhere
    expect(patternMatches('docs', 'src/docs.md')).toBe(false); // not a name match
    expect(patternMatches('readme.md', 'src/docs/readme.md')).toBe(true); // slash-less → basename anywhere
  });

  it('`**` spans segments', () => {
    expect(patternMatches('src/**/*.ts', 'src/lib/deep/cache.ts')).toBe(true);
    expect(patternMatches('src/**/*.ts', 'lib/cache.ts')).toBe(false);
  });

  it('a file pattern matches exactly; a slash-less pattern matches the basename anywhere (per spec)', () => {
    expect(patternMatches('env.ts', 'env.ts')).toBe(true);
    expect(patternMatches('env.ts', 'src/env.ts')).toBe(true); // no `/` in pattern → basename match, per the CODEOWNERS spec
    expect(patternMatches('env.ts', 'env.tsx')).toBe(false);
  });
});

describe('ownersForPath — last match wins', () => {
  const rules = parseCodeowners('* @alice\n/docs/ @bob\n/docs/guides/ @carol\n');
  it('the last matching rule owns the path', () => {
    expect(ownersForPath(rules, 'src/app.ts')[0].login).toBe('alice');
    expect(ownersForPath(rules, 'docs/runbook.md')[0].login).toBe('bob');
    expect(ownersForPath(rules, 'docs/guides/solid-2.md')[0].login).toBe('carol');
  });
});

describe('ownersOfPaths — the per-path decision core (pins the round-1 regression)', () => {
  const rules = parseCodeowners(
    '* @alice\n/docs/ @bob\n/scripts/ @carol some-org/some-team\n/tools/ dev@example.com\n',
  );
  it('the author must own the CHANGED paths, not merely appear in the file', () => {
    const docs = ownersOfPaths(rules, ['docs/runbook.md']);
    expect([...docs.pathOwners]).toEqual(['bob']); // alice has * but /docs/ wins
    expect(docs.unowned).toEqual([]);
    const mixed = ownersOfPaths(rules, ['docs/a.md', 'src/app.tsx']);
    expect(mixed.pathOwners.has('alice')).toBe(true);
    expect(mixed.pathOwners.has('bob')).toBe(true);
  });
  it('a path owned only by a team/email is unowned on a personal repo', () => {
    const d = ownersOfPaths(rules, ['tools/x.mjs']);
    expect(d.unowned).toEqual(['tools/x.mjs']); // emails authorize nothing
  });
  it('user owners and non-user owners are separated', () => {
    const d = ownersOfPaths(rules, ['scripts/x.mjs']);
    expect([...d.pathOwners]).toEqual(['carol']); // @carol is a user login
    expect([...d.nonUserOwners]).toEqual(['some-org/some-team']); // teams authorize nothing
  });
  it('no matching rule → unowned (fail closed)', () => {
    const d = ownersOfPaths(parseCodeowners('/docs/ @bob\n'), ['src/app.tsx']);
    expect(d.unowned).toEqual(['src/app.tsx']);
    expect(d.pathOwners.size).toBe(0);
  });
});

describe('isPlumbingPr', () => {
  const repository = 'tejus3131/orbit';
  it('the release PR (preview → main, same repo) is plumbing', () => {
    expect(
      isPlumbingPr({ baseRef: 'main', headRef: 'preview', headRepo: repository, repository }),
    ).toBe(true);
  });
  it('the history-absorption PR is NOT plumbing for this gate (base is preview)', () => {
    expect(
      isPlumbingPr({ baseRef: 'preview', headRef: 'main', headRepo: repository, repository }),
    ).toBe(false);
  });
  it('a fork branch literally named preview does not qualify (medium review note)', () => {
    expect(
      isPlumbingPr({ baseRef: 'main', headRef: 'preview', headRepo: 'attacker/fork', repository }),
    ).toBe(false);
  });
});

// The gate end to end, against a stubbed GitHub API (#325): a lookup sent
// to the wrong URL 404s and fails every PR to main, which no unit test of
// the pure helpers can see.
describe('the gate run', () => {
  const API = 'https://api.github.com';

  function runGate(owner) {
    const dir = mkdtempSync(path.join(tmpdir(), 'hotfix-gate-'));
    const codeowners = path.join(dir, 'CODEOWNERS');
    const stub = path.join(dir, 'stub.mjs');
    writeFileSync(codeowners, `* @${owner}\n`);
    const routes = {
      [`${API}/repos/o/r/pulls/1`]: { changed_files: 1 },
      [`${API}/repos/o/r/pulls/1/files?per_page=100&page=1`]: [{ filename: 'a.ts' }],
      [`${API}/users/alice`]: { login: 'alice' },
    };
    writeFileSync(
      stub,
      `const routes = ${JSON.stringify(routes)};
      globalThis.fetch = async (url) =>
        new Response(JSON.stringify(routes[url] ?? {}), { status: url in routes ? 200 : 404 });`,
    );
    const result = spawnSync(
      process.execPath,
      ['--import', pathToFileURL(stub).href, 'scripts/check-hotfix-gate.mjs'],
      {
        encoding: 'utf8',
        env: {
          GITHUB_TOKEN: 'stub',
          GH_REPOSITORY: 'o/r',
          PR_NUMBER: '1',
          PR_AUTHOR: owner,
          PR_BASE_REF: 'main',
          PR_HEAD_REF: 'preview',
          PR_HEAD_REPO: 'o/r',
          CODEOWNERS_FILE: codeowners,
        },
      },
    );
    rmSync(dir, { recursive: true, force: true });
    return result;
  }

  it('passes an owner whose login exists', () => {
    const { status, stderr } = runGate('alice');
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });

  it('fails closed on a login that does not exist', () => {
    const { status, stderr } = runGate('ghost');
    expect(stderr).toMatch(/ghost which does not resolve/);
    expect(status).toBe(1);
  });
});
