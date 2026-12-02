// Creates or updates the repository's issue labels from .github/labels.json
// (the triage policy in MAINTAINERS.md). Run by the maintainer, by hand:
//
//   node scripts/sync-labels.mjs            # apply
//   node scripts/sync-labels.mjs --dry-run  # print the gh commands only
//
// Needs an authenticated `gh` with write access to the repo. It uses
// `gh label create --force`, which creates a missing label or updates an
// existing one's color and description. It never deletes a label, so the
// bot-owned pr-intel labels and any hand-made ones are left alone.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const dryRun = process.argv.includes('--dry-run');
const labels = JSON.parse(readFileSync(new URL('../.github/labels.json', import.meta.url), 'utf8'));

for (const { name, color, description } of labels) {
  const args = ['label', 'create', name, '--color', color, '--description', description, '--force'];
  if (dryRun) {
    console.log(['gh', ...args.map((a) => JSON.stringify(a))].join(' '));
    continue;
  }
  execFileSync('gh', args, { stdio: 'inherit' });
}

console.log(`${dryRun ? 'Would sync' : 'Synced'} ${labels.length} labels.`);
