#!/usr/bin/env node
// Versioned releases (card #218) — the maintainer-facing half of the
// release pipeline. CI owns the publishing (deploy-prod's
// "Version release" step); this script only derives and writes repo
// files. It never tags, never calls `gh`, never publishes anything.
//
//   node scripts/release.mjs            draft the next version's changelog
//                                       section (range: last vX.Y.Z tag →
//                                       HEAD, or --from/--to to override)
//   node scripts/release.mjs --apply    also write package.json and the MCP
//                                       function's version file, in lockstep
//   node scripts/release.mjs notes      print CHANGELOG.md's section for the
//                                       CURRENT package.json version — what
//                                       deploy-prod publishes as the vX.Y.Z
//                                       release notes. Empty output when the
//                                       section is absent; never fails.
//   node scripts/release.mjs email      write content/emails/release-X.Y.Z.md
//                                       from that section: the email about the
//                                       release (ADR-0042). Edit it for people,
//                                       or delete it to send none. Written only
//                                       when the maintainer wants one.
//   node scripts/release.mjs blog-email write content/emails/blog-<today>.md with
//                                       the posts no email has named yet. Same
//                                       rules: delete a line, or the file.
//
// Semver policy (card #218): the count starts at 0.1.0; a release that
// holds a `feat` bumps the minor, anything else bumps the patch. Pre-1.0
// there are no major bumps — a breaking change is the maintainer's call,
// made by hand. The bump itself lands on `preview` through a small
// chore PR (the branch is protected, PR-only), so the release PR
// preview → main carries it without new commits.
//
// The CHANGELOG stays human-owned: the draft is assembled from
// conventional commit subjects (feat → Added, fix → Fixed, perf →
// Changed; the other types are process, not product, and the maintainer
// adds anything users actually feel by hand) and is EDITED for people
// before it lands — card and PR numbers never reach users.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

import { parseHeader } from './commit-conventions.mjs';

const MCP_VERSION_FILE = 'supabase/functions/mcp/version.ts';

/** Which commit types land in which Keep a Changelog group. The meta
 * types (chore/docs/ci/test/build/style/refactor/revert) are omitted:
 * the draft is a starting point for a human, not an audit log. */
const GROUPS = [
  ['Added', ['feat']],
  ['Fixed', ['fix']],
  ['Changed', ['perf']],
];

/**
 * The next version from the commit types in the release's range: any
 * `feat` → minor, else patch (fixes and chores both land as patch).
 * @param {string} current - the current X.Y.Z
 * @param {string[]} types - the commit types in range
 */
export function nextVersion(current, types) {
  const [major, minor, patch] = current.split('.').map(Number);
  return types.includes('feat') ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/**
 * A Keep a Changelog draft section for one version, from parsed
 * commits (`{ type, summary }`, git-log order). Empty groups drop out;
 * a range with nothing user-facing yields the bare heading for the
 * maintainer to fill.
 * @param {string} version
 * @param {string} date - YYYY-MM-DD
 * @param {{ type: string; summary: string }[]} commits
 */
export function draftSection(version, date, commits) {
  const body = [];
  for (const [heading, types] of GROUPS) {
    const bullets = commits.filter((commit) => types.includes(commit.type));
    if (bullets.length === 0) continue;
    body.push(`### ${heading}`);
    for (const commit of bullets) body.push(`- ${commit.summary}`);
    body.push('');
  }
  const section = `## [${version}] - ${date}`;
  const text = body.join('\n').trim();
  return text ? `${section}\n\n${text}\n` : `${section}\n`;
}

/**
 * CHANGELOG.md's section for one version: from the `## [<version>]`
 * heading to the next `## ` heading, trimmed. Empty string when the
 * version has no section — the caller falls back instead of failing
 * (a shipped deploy must never fail on its own release notes).
 * @param {string} changelog - the file's full text
 * @param {string} version
 */
export function extractNotes(changelog, version) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) return '';
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    body.push(line);
  }
  return body.join('\n').trim();
}

/** The first five points of a changelog section, new things first: a short
 * email that a person then edits. */
export function draftEmail(notes) {
  const points = (heading) =>
    notes
      .split(/^### /m)
      .filter((part) => part.startsWith(heading))
      .flatMap((part) => part.split(/^(?=- )/m).slice(1))
      .map((point) => point.trim());
  return [...points('Added'), ...points('Changed'), ...points('Fixed')].slice(0, 5).join('\n');
}

/** What an email says about a post, from the top of its file. */
export function postFacts(source) {
  const fact = (name) => source.match(new RegExp(`^${name}: *(.+)$`, 'm'))?.[1].trim() ?? '';
  return { title: fact('title'), description: fact('description'), date: fact('date') };
}

/** The posts for the next blog email, newest first: not named in an email
 * before, and not older than the last one.
 * @param {{ slug: string; date: string }[]} posts
 * @param {{ name: string; text: string }[]} emails - the blog emails so far */
export function postsToAnnounce(posts, emails) {
  const named = new Set(emails.flatMap(({ text }) => text.match(/(?<=^- ).+$/gm) ?? []));
  const last =
    emails
      .map(({ name }) => name.slice('blog-'.length))
      .sort()
      .at(-1) ?? '';
  return posts
    .filter(({ slug, date }) => !named.has(slug) && date >= last)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ slug }) => slug);
}

/** The vX.Y.Z tag matching a full semver, so `v*`-prefixed non-version
 * tags can never seed a draft range. */
const VERSION_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** The highest vX.Y.Z tag reachable from HEAD, or '' when none exists
 * (before the first versioned release). */
function latestVersionTag() {
  const tags = execFileSync('git', ['tag', '-l', '--merged', 'HEAD'], { encoding: 'utf8' })
    .split('\n')
    .filter((tag) => VERSION_TAG.test(tag));
  tags.sort((a, b) => {
    const [aM, am, ap] = a.slice(1).split('.').map(Number);
    const [bM, bm, bp] = b.slice(1).split('.').map(Number);
    return aM - bM || am - bm || ap - bp;
  });
  return tags.at(-1) ?? '';
}

/** Parsed conventional commits in `from..to`, in git-log (newest first)
 * order. Subjects outside the grammar (release-PR merge subjects,
 * pre-convention history) drop out — they carry no product signal. */
function commitsInRange(from, to) {
  const subjects = execFileSync('git', ['log', '--format=%s', `${from}..${to}`], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  return subjects.map(parseHeader).filter(Boolean);
}

// The CLI half — guarded so importing the module (the tests) runs none
// of it: no chdir, no git, no process.exit.
if (import.meta.main) {
  const args = process.argv.slice(2);
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  process.chdir(root);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

  // notes — the deploy-prod release-notes half. Reads the CURRENT version's
  // CHANGELOG section; prints nothing (exit 0) when CHANGELOG.md or the
  // section is missing, so the workflow falls back to generated notes
  // instead of failing a deploy whose legs already shipped.
  if (args[0] === 'notes') {
    if (existsSync('CHANGELOG.md')) {
      const notes = extractNotes(readFileSync('CHANGELOG.md', 'utf8'), pkg.version);
      if (notes) console.log(notes);
    }
    process.exit(0);
  }

  if (args[0] === 'email') {
    const file = `content/emails/release-${pkg.version}.md`;
    const points = draftEmail(extractNotes(readFileSync('CHANGELOG.md', 'utf8'), pkg.version));
    if (!points) throw new Error(`CHANGELOG.md has nothing for ${pkg.version}`);
    writeFileSync(file, `${points}\n`, { flag: 'wx' });
    console.log(`Wrote ${file}. Edit it for people, or delete it to send none.`);
    process.exit(0);
  }

  if (args[0] === 'blog-email') {
    const read = (folder, wanted) =>
      readdirSync(folder)
        .filter((file) => wanted.test(file))
        .map((file) => ({
          name: file.slice(0, -3),
          text: readFileSync(`${folder}/${file}`, 'utf8'),
        }));
    const slugs = postsToAnnounce(
      read('content/blog', /\.md$/).map(({ name, text }) => ({ slug: name, ...postFacts(text) })),
      read('content/emails', /^blog-.+\.md$/),
    );
    if (slugs.length === 0) throw new Error('Every post was in an email already');
    const file = `content/emails/blog-${new Date().toISOString().slice(0, 10)}.md`;
    writeFileSync(file, `${slugs.map((slug) => `- ${slug}`).join('\n')}\n`, { flag: 'wx' });
    console.log(`Wrote ${file}. The first post is the subject. Delete a line to leave a post out.`);
    process.exit(0);
  }

  const apply = args.includes('--apply');
  const argLine = args.join(' ');
  const explicitFrom = argLine.match(/--from[= ](\S+)/)?.[1];
  const from = (explicitFrom ?? latestVersionTag()).trim();
  const to = (argLine.match(/--to[= ](\S+)/)?.[1] ?? 'HEAD').trim();

  if (!from) {
    console.error(
      'No vX.Y.Z tag is reachable from HEAD. The first release (0.1.0) is hand-written in CHANGELOG.md — cut it before drafting the next version.',
    );
    process.exit(1);
  }

  const commits = commitsInRange(from, to);
  const version = nextVersion(
    pkg.version,
    commits.map((commit) => commit.type),
  );
  const date = new Date().toISOString().slice(0, 10);

  console.log(`# ${commits.length} conventional commit(s) in ${from}..${to}\n`);
  console.log(draftSection(version, date, commits));
  console.log(
    '# Edit this for people, then paste it into CHANGELOG.md above the last released section.\n' +
      '# Card and PR numbers stay out; users never see them.',
  );

  if (apply) {
    writeFileSync('package.json', `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);
    writeFileSync(
      MCP_VERSION_FILE,
      `// The version this MCP deployment ships (card #218) — initialize's\n` +
        `// serverInfo.version. Mirrors package.json's version: the bundle cannot\n` +
        `// import the repo root (the same rule as brand.json), so this file is\n` +
        `// the copy scripts/release.mjs --apply writes in lockstep, and\n` +
        `// src/lib/version.test.tsx fails when the two ever drift.\n` +
        `export const APP_VERSION = '${version}';\n`,
    );
    console.log(`\n# wrote package.json and ${MCP_VERSION_FILE} → ${version}`);
  }
}
