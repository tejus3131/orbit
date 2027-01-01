// Pictures for a pull request, without a branch for them.
//
//   pnpm pr:pictures <pull request> <file.png …>
//
// They are stored under `refs/pictures/all`: git keeps what is there, but it is
// not a branch, so it is in no branch list and in nobody's clone. Prints the
// Markdown to paste; the links name a commit, so they never change or break.
// The repository is public, and so is every picture: test data only.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REF = 'refs/pictures/all';
const KINDS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const MAX = 5 * 1024 * 1024;

/** What is wrong with the request, or null. */
export function problem(pull, files) {
  if (!/^\d+$/.test(pull ?? '') || !files.length)
    return 'Use: pnpm pr:pictures <pull request number> <file.png …>';
  const names = files.map((file) => path.basename(file));
  const odd = names.find((name) => !KINDS.has(path.extname(name).toLowerCase()));
  if (odd) return `${odd} is not a picture`;
  const twice = names.find((name, at) => names.indexOf(name) !== at);
  return twice ? `Two files are called ${twice}` : null;
}

export function markdown(repo, commit, pull, names) {
  return names
    .map((name) => {
      const file = encodeURIComponent(name);
      const alt = path.parse(name).name.replace(/[[\]]/g, '');
      return `![${alt}](https://github.com/${repo}/blob/${commit}/${pull}/${file}?raw=true)`;
    })
    .join('\n');
}

function main([pull, ...files]) {
  const wrong =
    problem(pull, files) ??
    files.filter((file) => statSync(file).size > MAX).map((file) => `${file} is over 5 MB`)[0];
  if (wrong) {
    console.error(`✗ ${wrong}`);
    process.exit(1);
  }
  const folder = mkdtempSync(path.join(tmpdir(), 'pr-pictures-'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(folder, 'index') };
  const git = (...args) => execFileSync('git', args, { env, encoding: 'utf8' }).trim();
  try {
    const remote = git('remote', 'get-url', 'origin');
    const repo = remote.match(/[:/]([^/:]+\/[^/]+?)(?:\.git)?$/)[1];
    const last = git('ls-remote', 'origin', REF).split('\t')[0];
    if (last) {
      git('fetch', '--quiet', '--no-tags', 'origin', REF);
      git('read-tree', last);
    }
    for (const file of files) {
      const blob = git('hash-object', '-w', '--no-filters', '--', file);
      git('update-index', '--add', '--cacheinfo', `100644,${blob},${pull}/${path.basename(file)}`);
    }
    const parent = last ? ['-p', last] : [];
    const commit = git('commit-tree', git('write-tree'), ...parent, '-m', `Pictures for ${pull}`);
    // Refused when someone else added pictures in between: run it again.
    git('push', '--quiet', 'origin', `${commit}:${REF}`);
    console.log(
      markdown(
        repo,
        commit,
        pull,
        files.map((file) => path.basename(file)),
      ),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`)
  main(process.argv.slice(2));
