// What the text box holds, back to Markdown. A block nobody changed is saved as
// it was written; a changed one is written anew, with as few backslashes as
// reading it back allows.
import type { Mark, Node } from 'prosemirror-model';

import { encodeLabel } from '../../lib/reference-label';
import { parse, sources } from './parse';
import { chipOf, nodes as N } from './schema';

/** Nothing worth saving or sending: only empty lines, lists and quotes. */
export function isEmpty(doc: Node): boolean {
  let empty = true;
  doc.descendants((node) => {
    if (node.isText ? node.text!.trim() : node.isAtom && node.type !== N.hard_break) empty = false;
    return empty;
  });
  return empty;
}

const encodeAddress = (href: string): string =>
  href.replace(/[\s()<>]/g, (character) =>
    character === '(' ? '%28' : character === ')' ? '%29' : encodeURIComponent(character),
  );

/** An address in the text is a link by itself. */
const isAuto = (text: string, href: string): boolean =>
  text === href || `mailto:${text}` === href || `http://${text}` === href;

// ── the same or not ──────────────────────────────────────────────────

type Run = { text: string; marks: string[] };

/** What a line of text says, without what Markdown cannot tell apart: spaces at
 *  the edge of bold words, and a plain address or `#12` beside its link. */
function lines(node: Node): Run[][] {
  const out: Run[][] = [[]];
  const add = (text: string, list: string[]) => {
    const line = out.at(-1)!;
    const before = line.at(-1);
    if (!text) return;
    if (before && before.marks.join() === list.join()) before.text += text;
    else line.push({ text, marks: list });
  };
  const runs: { text: string; marks: readonly Mark[] }[] = [];
  node.forEach((child) => {
    const text =
      child.type === N.hard_break
        ? '\n'
        : child.type === N.image
          ? `\u0002${child.attrs.src} ${child.attrs.alt} ${child.attrs.title ?? ''}\u0002`
          : child.type === N.reference && chipOf(child).kind !== 'cite'
            ? `\u0003${child.attrs.href} ${child.attrs.label}\u0003`
            : child.type === N.reference
              ? `#${chipOf(child).id}`
              : child.text!;
    runs.push({ text, marks: child.marks });
  });
  for (const { text, marks } of runs) {
    if (text === '\n') {
      out.push([]);
      continue;
    }
    const verbatim = marks.some((mark) => mark.type.spec.code);
    const names = marks
      .filter((mark) => mark.type.name !== 'link' || !isAuto(text, mark.attrs.href))
      .map((mark) =>
        mark.type.name === 'link'
          ? `link ${encodeAddress(mark.attrs.href)} ${mark.attrs.title ?? ''}`
          : mark.type.name,
      )
      .sort();
    const [, lead, words, trail] = /^(\s*)([^]*?)(\s*)$/.exec(text)!;
    if (verbatim || !words) add(text, verbatim ? names : []);
    else {
      add(lead!, []);
      add(words, names);
      add(trail!, []);
    }
  }
  for (const line of out) {
    if (line[0]) line[0].text = line[0].text.trimStart();
    const last = line.at(-1);
    if (last) last.text = last.text.trimEnd();
  }
  return out.map((line) => line.filter((run) => run.text));
}

/** Two texts with the same shape look the same to a reader. */
export function shape(node: Node): unknown {
  const attrs = Object.entries(node.attrs).filter(([name]) => name !== 'marker');
  if (node.isTextblock) {
    const text = node.type.spec.code ? node.textContent : lines(node);
    return [node.type.name, attrs, text];
  }
  const inside: unknown[] = [];
  node.forEach((child) => {
    const empty = child.type === N.paragraph && lines(child).every((line) => !line.length);
    if (!empty) inside.push(shape(child));
  });
  return [node.type.name, attrs, inside];
}

// ── one line of words ────────────────────────────────────────────────

/** The ways to write the same words, the plainest first. */
type Way = { em: '_' | '*'; escape: boolean; force?: boolean; bare?: boolean };
const WAYS: Way[] = [
  { em: '_', escape: false },
  { em: '*', escape: false },
  { em: '_', escape: true },
  { em: '*', escape: true },
  { em: '*', escape: true, force: true },
];

const ADDRESS = /((?:https?:\/\/|www\.)[^\s<]+)/i;

const escapeWords = (text: string): string =>
  text
    .split(ADDRESS)
    .map((part, at) =>
      at % 2
        ? part
        : part
            .replace(/&(?=#?\w+;)/g, '&amp;')
            .replace(/[\\`*[\]<~]/g, '\\$&')
            .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_'),
    )
    .join('');

/** What would start a heading, a list, a quote, a rule or a table. */
const escapeStart = (line: string): string =>
  line
    .replace(/^(#{1,6}|[-+])(?=\s|$)/, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^>/, '\\>')
    .replace(/^(?=[-=:|\s]+$)/, '\\');

function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$|^ .*\S.* $/.test(text) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** When no way of writing the formats is read back right, the words win. */
const BARE: Way = { em: '*', escape: true, bare: true };

const ORDER = ['strong', 'em', 'strike', 'link'];
// Around a mark's sign, to find the places Markdown would not read it.
const OPEN = '\u0001';
const CLOSE = '\u0004';

function writeRuns(all: Node[], done: readonly Mark[], way: Way): string {
  let out = '';
  for (let at = 0; at < all.length;) {
    const node = all[at]!;
    // The mark that goes on the longest is the outer one.
    let mark: Mark | undefined;
    let end = at + 1;
    for (const candidate of node.marks
      .filter(
        (one) =>
          (way.bare ? one.type.name === 'link' : ORDER.includes(one.type.name)) &&
          !done.some((other) => other.eq(one)),
      )
      .sort((a, b) => ORDER.indexOf(a.type.name) - ORDER.indexOf(b.type.name))) {
      let to = at + 1;
      while (to < all.length && candidate.isInSet(all[to]!.marks)) to++;
      if (!mark || to > end) [mark, end] = [candidate, to];
    }
    if (!mark) {
      out += writeNode(node, way);
      at++;
      continue;
    }
    const inside = writeRuns(all.slice(at, end), [...done, mark], way);
    const [, lead, words, trail] = /^(\s*)([^]*?)(\s*)$/.exec(inside)!;
    at = end;
    if (!words) {
      out += inside;
      continue;
    }
    const sign = { strong: '**', em: way.em, strike: '~~' }[mark.type.name];
    if (sign) out += `${lead}${OPEN}${sign}${words}${sign}${CLOSE}${trail}`;
    else {
      const { href, title } = mark.attrs as { href: string; title: string | null };
      const plain = all.slice(end - 1, end)[0]!.text;
      const quoted = title ? ` "${title.replace(/["\\]/g, '\\$&')}"` : '';
      out +=
        !title && inside === escapeOr(plain, way) && isAuto(plain ?? '', href)
          ? plain!
          : `${lead}[${words}](${encodeAddress(href)}${quoted})${trail}`;
    }
  }
  return out;
}

const escapeOr = (text: string | undefined, way: Way): string =>
  way.escape ? escapeWords(text ?? '') : (text ?? '');

function writeNode(node: Node, way: Way): string {
  if (node.type === N.reference) {
    const { kind, id } = chipOf(node);
    if (kind === 'cite') return `#${id}`;
    // In brackets, so that the next word cannot become part of it.
    if (kind === 'place') return `<${id}>`;
    return `[${kind === 'tag' ? '#' : ''}${encodeLabel(node.attrs.label)}](${node.attrs.href})`;
  }
  if (node.type === N.image) {
    const { src, alt, title } = node.attrs;
    const quoted = title ? ` "${title.replace(/["\\]/g, '\\$&')}"` : '';
    return `![${alt.replace(/[[\]\\]/g, '\\$&')}](${encodeAddress(src)}${quoted})`;
  }
  const text = node.text ?? '';
  if (node.marks.some((mark) => mark.type.name === 'source')) return text;
  if (node.marks.some((mark) => mark.type.name === 'code')) return codeSpan(text);
  return escapeOr(text, way);
}

/** Markdown reads `**"a"**b` as stars. A letter written as a code lets it see
 *  the end of the bold words. */
const entity = (character: string) => `&#${character.codePointAt(0)};`;
const force = (line: string): string =>
  line
    .replace(/([\p{L}\p{N}])(?=\u0001(?:\*+|~~)[^\p{L}\p{N}\s])/gu, entity)
    .replace(
      /([^\p{L}\p{N}\s](?:\*+|~~)\u0004+)([\p{L}\p{N}])/gu,
      (_, before: string, letter: string) => before + entity(letter),
    );

function writeLines(node: Node, way: Way): string {
  const rows: Node[][] = [[]];
  node.forEach((child) => {
    if (child.type === N.hard_break) rows.push([]);
    else rows.at(-1)!.push(child);
  });
  return rows
    .map((row) => {
      const line = writeRuns(row, [], way).trim();
      const clean = (way.force ? force(line) : line).replace(/[\u0001\u0004]/g, '');
      return way.escape ? escapeStart(clean) : clean;
    })
    .join(node.type === N.heading ? ' ' : '\n')
    .replace(/^\n+|\n+$/g, '');
}

function writeTextblock(node: Node): string {
  const start = node.type === N.heading ? `${'#'.repeat(node.attrs.level)} ` : '';
  const wanted = JSON.stringify(shape(node));
  for (const way of WAYS) {
    const text = start + writeLines(node, way);
    const back = parse(text);
    if (back.childCount === 1 && JSON.stringify(shape(back.child(0))) === wanted) return text;
  }
  return start + writeLines(node, BARE);
}

// ── blocks ───────────────────────────────────────────────────────────

const written = new WeakMap<Node, string>();

function write(node: Node, before?: Node): string {
  const known = written.get(node);
  if (known !== undefined && !isList(node)) return known;
  const text = writeBlock(node, before);
  written.set(node, text);
  return text;
}

const isList = (node: Node | undefined) =>
  node?.type === N.bullet_list || node?.type === N.ordered_list;

function writeBlock(node: Node, before?: Node): string {
  switch (node.type) {
    case N.blockquote:
      return writeBlocks(node)
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case N.bullet_list:
    case N.ordered_list:
      return writeList(node, before);
    case N.code_block: {
      const text = node.textContent;
      const longest = Math.max(2, ...[...text.matchAll(/`{3,}/g)].map(([run]) => run.length));
      const fence = '`'.repeat(longest + 1);
      return `${fence}${node.attrs.info}\n${text}${text ? '\n' : ''}${fence}`;
    }
    case N.source_block:
      return node.textContent;
    case N.horizontal_rule:
      return '---';
    default:
      return writeTextblock(node);
  }
}

function writeList(list: Node, before?: Node): string {
  const ordered = list.type === N.ordered_list;
  // Two lists in a row with the same sign would become one.
  let marker = list.attrs.marker as string;
  if (before?.type === list.type && before.attrs.marker === marker) {
    marker = ordered ? (marker === '.' ? ')' : '.') : marker === '-' ? '*' : '-';
  }
  const items: string[] = [];
  list.forEach((item, _offset, index) => {
    const sign = `${ordered ? `${list.attrs.start + index}` : ''}${marker} `;
    const { checked } = item.attrs;
    const task = checked === null ? '' : checked ? '[x] ' : '[ ] ';
    const body = task + writeBlocks(item, list.attrs.tight);
    items.push(`${sign}${body.replace(/\n(?=[^\n])/g, `\n${' '.repeat(sign.length)}`)}`.trimEnd());
  });
  return items.join(list.attrs.tight ? '\n' : '\n\n');
}

/** What may follow a line of words without an empty line between. */
const follows = (node: Node): boolean =>
  node.type === N.bullet_list ||
  node.type === N.code_block ||
  node.type === N.blockquote ||
  (node.type === N.ordered_list && node.attrs.start === 1);

function writeBlocks(parent: Node, tight = false): string {
  let out = '';
  let last: Node | undefined;
  parent.forEach((node, _offset, index) => {
    let kept = sources.get(node);
    if (
      kept?.open &&
      (kept.before !== last || (kept.next ?? null) !== parent.maybeChild(index + 1))
    )
      kept = undefined;
    const text = kept?.text ?? write(node, last);
    if (!text) return;
    if (last) {
      const before = sources.get(last);
      if (kept && before?.next === node) out += before.gap;
      else if (tight && last.type === N.paragraph && follows(node)) out += '\n';
      else out += '\n\n';
    }
    out += text;
    last = node;
  });
  if (parent.type === N.doc && last) {
    const before = sources.get(last);
    if (before && !before.next) out += before.gap;
  }
  return out;
}

export function serialize(doc: Node): string {
  return isEmpty(doc) ? '' : writeBlocks(doc);
}
