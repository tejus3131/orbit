#!/usr/bin/env node
// Docs checks (#98): metadata, relative links + anchors, and cited repo
// paths. Offline, dependency-free; `pnpm docs:check` runs it and CI's
// `docs` job runs the same script. `--stale` prints the staleness report
// (Last verified > 90 days or `unverified`) as Markdown instead.
//
// Usage: node scripts/check-docs.mjs [--metadata] [--links] [--citations] [--stale]
//   (no flag = metadata + links + citations)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
process.chdir(ROOT);

const args = new Set(process.argv.slice(2));
const all = ![...args].some((a) => ['--metadata', '--links', '--citations', '--stale'].includes(a));
const run = (flag) => all || args.has(flag);

// Tracked + untracked-but-not-ignored, so a new doc is checked before `git add`.
const mdFiles = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '--', '*.md', '.github/**/*.md'],
  { encoding: 'utf8' },
)
  .split('\n')
  .filter((f) => f && existsSync(f) && !f.startsWith('node_modules/'))
  .filter((f, i, a) => a.indexOf(f) === i)
  .sort();
const docFiles = mdFiles.filter((f) => f.startsWith('docs/'));

const read = (f) => readFileSync(f, 'utf8');

/** Lines outside fenced code blocks, with inline code kept (citations live there). */
function proseLines(src) {
  const out = [];
  let fence = null;
  src.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*(`{3,}|~{3,})/);
    if (m) {
      if (!fence) fence = m[1][0];
      else if (m[1][0] === fence) fence = null;
      return;
    }
    if (!fence) out.push({ n: i + 1, text: line });
  });
  return out;
}

// ---------------------------------------------------------------- metadata
const REQUIRED = ['Type', 'Status', 'Owner', 'Created', 'Last verified', 'Describes'];
const DESCRIBES = /^(current|target|evidence|n\/a)\b/i;
const VERIFIED = /^(\d{4}-\d{2}-\d{2}|unverified)\b/;

/** `**Key:** value` pairs from the header (everything before the first `## `). */
function metadata(src) {
  const head = src.split(/\n## /)[0];
  const meta = {};
  for (const m of head.matchAll(
    /\*\*([A-Za-z][A-Za-z ]*?):\*\*\s*([^*\n]*?)(?=\s*(?:·|\*\*[A-Za-z][A-Za-z ]*?:\*\*|$))/gm,
  )) {
    if (!(m[1] in meta)) meta[m[1]] = m[2].trim();
  }
  return meta;
}

const metadataExempt = (f) =>
  f.startsWith('docs/process/templates/') || path.basename(f) === 'README.md';

function checkMetadata() {
  const errors = [];
  for (const f of docFiles) {
    if (metadataExempt(f)) continue;
    const meta = metadata(read(f));
    // ADRs carry MADR's `Date` (the decision date) in place of `Created`.
    if (f.startsWith('docs/decisions/') && !meta['Created'] && meta['Date'])
      meta['Created'] = meta['Date'];
    const missing = REQUIRED.filter((k) => !meta[k]);
    if (missing.length)
      errors.push(`${f}: missing metadata ${missing.map((k) => `**${k}:**`).join(', ')}`);
    if (meta['Describes'] && !DESCRIBES.test(meta['Describes']))
      errors.push(
        `${f}: **Describes:** must start with current | target | evidence (got "${meta['Describes']}")`,
      );
    if (meta['Last verified'] && !VERIFIED.test(meta['Last verified']))
      errors.push(
        `${f}: **Last verified:** must be YYYY-MM-DD or unverified (got "${meta['Last verified']}")`,
      );
  }
  return errors;
}

// ------------------------------------------------------------------- links
/** GitHub's heading slugger: lowercase, drop punctuation, spaces → hyphens, dedupe. */
function anchorsOf(file) {
  const seen = new Map();
  const anchors = new Set();
  for (const { text } of proseLines(read(file))) {
    const h = text.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    let slugSrc = null;
    if (h) slugSrc = h[1];
    for (const m of text.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) anchors.add(m[1]);
    if (slugSrc === null) continue;
    // Inline HTML in a heading doesn't reach the slug. Strip tags to a
    // fixpoint (one pass leaves `<<a>b>`-style remnants); the result is
    // only compared against link anchors, never rendered.
    let stripped = slugSrc.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    for (let prev = null; prev !== stripped;) {
      prev = stripped;
      stripped = stripped.replace(/<[^<>]*>/g, '');
    }
    let slug = stripped
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    if (n) slug = `${slug}-${n}`;
    anchors.add(slug);
  }
  return anchors;
}
const anchorCache = new Map();
const anchorsFor = (f) => {
  if (!anchorCache.has(f)) anchorCache.set(f, anchorsOf(f));
  return anchorCache.get(f);
};

function checkLinks() {
  const errors = [];
  let count = 0;
  for (const f of mdFiles) {
    for (const { n, text } of proseLines(read(f))) {
      const plain = text.replace(/`[^`]*`/g, '``');
      const targets = [
        ...[...plain.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)].map((m) => m[1]),
        ...[...plain.matchAll(/^\s*\[[^\]]+\]:\s*<?(\S+?)>?(?:\s|$)/g)].map((m) => m[1]),
      ];
      for (const target of targets) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, mailto:, …
        count++;
        const [p, anchor] = target.split('#');
        const resolved =
          p === '' ? f : path.posix.normalize(path.posix.join(path.posix.dirname(f), decodeURI(p)));
        if (p.startsWith('/')) {
          errors.push(`${f}:${n}: absolute link "${target}" (use a relative path)`);
          continue;
        }
        if (!existsSync(resolved)) {
          errors.push(`${f}:${n}: broken link "${target}" (${resolved} does not exist)`);
          continue;
        }
        if (anchor && resolved.endsWith('.md') && statSync(resolved).isFile()) {
          if (!anchorsFor(resolved).has(decodeURIComponent(anchor).toLowerCase()))
            errors.push(
              `${f}:${n}: broken anchor "${target}" (no heading #${anchor} in ${resolved})`,
            );
        }
      }
    }
  }
  return { errors, count };
}

// --------------------------------------------------------------- citations
const CITE = /^(src|supabase|scripts|\.github|docs)\/[^\s`]*$/;

function checkCitations() {
  const errors = [];
  let count = 0;
  for (const f of mdFiles) {
    for (const { n, text } of proseLines(read(f))) {
      for (const m of text.matchAll(/`([^`\n]+)`/g)) {
        let p = m[1].trim();
        if (!CITE.test(p)) continue;
        // Patterns and placeholders aren't citations of one file.
        if (/[*?{}<>[\]$…]|\.\.\./.test(p)) continue;
        // A path in another repo (right after its URL), or one a plan
        // proposes ("`path` (new)"), isn't a claim about this repo.
        const before = text.slice(0, m.index);
        const after = text.slice(m.index + m[0].length);
        if (/https?:\/\/\S+\s*$/.test(before) || /^\s*\((new|planned)\b/.test(after)) continue;
        p = p.replace(/[#:].*$/, '').replace(/[.,;)]+$/, '');
        count++;
        if (!existsSync(p)) errors.push(`${f}:${n}: cited path \`${m[1]}\` does not exist`);
      }
    }
  }
  return { errors, count };
}

// --------------------------------------------------------------- staleness
function staleReport() {
  const now = new Date();
  const rows = [];
  for (const f of docFiles) {
    if (metadataExempt(f)) continue;
    const meta = metadata(read(f));
    // Frozen evidence records the past; re-verifying it means nothing.
    if (/^evidence\b/i.test(meta['Describes'] ?? '')) continue;
    const v = (meta['Last verified'] ?? '').match(VERIFIED)?.[1];
    if (!v || v === 'unverified') {
      rows.push({ f, v: v ?? '(missing)', age: Infinity });
      continue;
    }
    const age = Math.floor((now - new Date(`${v}T00:00:00Z`)) / 86_400_000);
    if (age > 90) rows.push({ f, v, age });
  }
  rows.sort((a, b) => b.age - a.age || a.f.localeCompare(b.f));
  const lines = [
    '## Docs staleness report',
    '',
    `${rows.length} doc(s) are unverified or were last verified more than 90 days ago (as of ${now.toISOString().slice(0, 10)}). Frozen evidence (\`Describes: evidence\`) is exempt.`,
    'To verify one: check it against the code, fix what is wrong, then set **Last verified:** to that date (`docs/standards/documentation.md` §7).',
    '',
  ];
  if (rows.length) {
    lines.push('| Doc | Last verified | Age (days) |', '| --- | --- | --- |');
    for (const r of rows)
      lines.push(`| \`${r.f}\` | ${r.v} | ${Number.isFinite(r.age) ? r.age : '—'} |`);
  }
  return lines.join('\n');
}

// -------------------------------------------------------------------- main
if (args.has('--stale')) {
  console.log(staleReport());
  process.exit(0);
}

let failed = false;
const report = (name, errors, extra = '') => {
  if (errors.length) {
    failed = true;
    console.error(`✗ ${name}: ${errors.length} problem(s)${extra}`);
    for (const e of errors) console.error(`  ${e}`);
  } else console.log(`✓ ${name}${extra}`);
};
if (run('--metadata'))
  report(
    'metadata',
    checkMetadata(),
    ` (${docFiles.filter((f) => !metadataExempt(f)).length} docs)`,
  );
if (run('--links')) {
  const { errors, count } = checkLinks();
  report('links', errors, ` (${count} relative links in ${mdFiles.length} files)`);
}
if (run('--citations')) {
  const { errors, count } = checkCitations();
  report('citations', errors, ` (${count} cited paths)`);
}
process.exit(failed ? 1 : 0);
