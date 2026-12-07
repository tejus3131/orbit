// Chip class parity (#263): every chip class the code puts on an
// element must have a CLASS selector in app.css, and no class list may
// carry a `?`-mangled fragment. The --fd-* → --orb-* rename (5bdc2c0)
// ran a pattern that also ate the selector's leading `.` and the `?` of
// adjacent punctuation: `.fd-mention` became the element selector
// `orb-mention` (no such element exists), `'fd-chip fd-chip-user'`
// became `'orb-chip ?chip-user'`. Chips rendered as plain text with
// their styles sitting dead in the stylesheet. Both halves are pinned
// here from the string level — JSX class attributes, classList calls
// and chip.className assignments are all quoted strings in source.
//
// The scan is one-directional on purpose: a chip class USED in code
// without a matching style is the bug (invisible chips); a style no
// code uses yet is dead weight, not a failure.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { lineDiff } from './diff';

// The client build rewrites `new URL(…, import.meta.url)`, so paths are
// resolved from the module directory instead (probe-verified).
const moduleDir = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = resolve(moduleDir, '..');

/** The semantic chip namespace (app.css's chip/ref/diff/timeline rules).
 *  Tailwind token utilities (text-orb-xs, bg-orb-bg-1 …) live in the
 *  @theme mapping, not app.css, so they are not scanned. */
const CHIP_CLASS =
  /(?<![a-zA-Z0-9-])orb-(?:mention|all-ref|team-ref|board-ref|card-ref|tag-ref|prio-ref|locked-ref|backlink|timeline|chat-anchor|composer|chip(?:-[a-z]+)?|diff(?:-[a-z]+)?)\b/g;

/** Chip classes that carry no rule of their own by design — markers that
 *  ride another chip's style (they had no rule before the rename either). */
const MARKER_CLASSES = new Set([
  'orb-team-ref', // team chips also wear orb-mention; that rule styles them
  'orb-diff', // the diff container; its rows (orb-diff-*) carry the styling
]);

/** String literals of a source file, with line and block comments
 *  skipped (a prose apostrophe in a comment would otherwise open a
 *  phantom string). Apostrophes in JSX text can still pair across
 *  attribute boundaries; chip tokens inside such a phantom still count
 *  for coverage, and the mangled-fragment check only fires on bare
 *  class-shaped `?name` tokens, so the phantom's non-class payload is
 *  inert. */
function stringLiterals(text: string): Array<{ value: string; line: number }> {
  const literals: Array<{ value: string; line: number }> = [];
  const stringOrComment = /(['"`])(?:\\[\s\S]|(?!\1)[\s\S])*?\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  for (const match of text.matchAll(stringOrComment)) {
    const quote = match[1];
    if (!quote) continue; // a comment, not a string
    const before = text.slice(0, match.index);
    literals.push({
      value: match[0].slice(1, -1),
      line: before.split('\n').length,
    });
  }
  return literals;
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(path);
  }
  return out;
}

/** Every class selector app.css defines. Element selectors are
 *  deliberately NOT extracted — an `orb-mention { }` rule is exactly the
 *  damage this test exists to catch. */
function classSelectors(css: string): Set<string> {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const defined = new Set<string>();
  // Each chunk is one selector list (or an at-rule prelude, skipped) —
  // declarations live between braces and never match.
  for (const chunk of noComments.match(/[^{}]+\{/g) ?? []) {
    if (chunk.trimStart().startsWith('@')) continue;
    for (const m of chunk.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)) defined.add(m[1]!);
  }
  return defined;
}

const appCss = readFileSync(resolve(moduleDir, '../app.css'), 'utf8');
const defined = classSelectors(appCss);

/** The chip classes the code uses: token → the sites that use it. */
const used = new Map<string, string[]>();
/** `?`-mangled fragments inside class lists (the 5bdc2c0 signature). */
const mangled: string[] = [];

for (const path of sourceFiles(SRC_ROOT)) {
  const rel = path.slice(SRC_ROOT.length);
  const text = readFileSync(path, 'utf8');
  for (const literal of stringLiterals(text)) {
    const classes = [...literal.value.matchAll(CHIP_CLASS)].map((m) => m[0]);
    if (classes.length === 0) continue;
    // Only bare class-shaped `?name` fragments count as mangled: JSX
    // prose apostrophes can open phantom strings that swallow nearby
    // code (?? operators, ?chat= URLs), and those are not classes.
    for (const token of literal.value.split(/\s+/)) {
      if (/^\?[a-z][a-z0-9-]*$/.test(token)) mangled.push(`${rel}:${literal.line} → "${token}"`);
    }
    for (const name of classes) {
      const sites = used.get(name) ?? [];
      sites.push(`${rel}:${literal.line}`);
      used.set(name, sites);
    }
  }
}

describe('chip classes used in code have a matching style', () => {
  it('has no ?-mangled class fragments in class lists', () => {
    expect(mangled).toEqual([]);
  });

  it('defines a class selector for every chip class the code uses', () => {
    const missing = [...used.entries()]
      .filter(([name]) => !defined.has(name) && !MARKER_CLASSES.has(name))
      .map(([name, sites]) => `${name} (used at ${sites.join(', ')})`);
    expect(
      missing,
      'chip classes with no .class rule in app.css — an element selector ' +
        '(orb-mention { … }) does not style anything',
    ).toEqual([]);
  });

  it('styles every row class the description diff composes', () => {
    // DescriptionDiffEvent builds `orb-diff-${row.type}` for non-fold
    // rows; the composed names must exist as class selectors too.
    const rowTypes = new Set(lineDiff('a\nb\nc', 'a\nB\nc\nd').map((op) => op.type));
    for (const type of rowTypes) {
      expect(defined.has(`orb-diff-${type}`), `.orb-diff-${type} rule`).toBe(true);
    }
  });

  it('sees the chip namespace at all (the scan is not vacuous)', () => {
    // The scan's anchor: if a rename or a refactor made the regex miss
    // everything, the two checks above would pass vacuously.
    expect(used.size).toBeGreaterThan(10);
    expect(used.has('orb-mention')).toBe(true);
    expect(defined.has('orb-mention')).toBe(true);
  });
});
