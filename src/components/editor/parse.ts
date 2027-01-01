// Markdown to what the text box holds. It reads with the same parser as the
// rendered text (lib/markdown.ts), so both agree on what is bold.
import { Marked, type Token, type Tokens } from 'marked';
import type { Mark, Node } from 'prosemirror-model';

import { decodeLabel } from '../../lib/reference-label';
import { referenceOf } from '../../lib/reference-kinds';
import { marks as M, nodes as N, schema } from './schema';

const marked = new Marked({ gfm: true, breaks: true });

/** Whether a card with this number exists, so that `#12` is a chip. */
export type Known = (number: number) => boolean;
const NONE: Known = () => false;

/** The text a block was read from, what separated it from the next one, and
 *  which one that was. A block nobody changed is saved as exactly this. */
export type Source = { text: string; gap: string; before?: Node; next?: Node; open: boolean };
export const sources = new WeakMap<Node, Source>();

let decoder: HTMLTextAreaElement | undefined;
const decode = (text: string): string => {
  if (!/&#?\w+;/.test(text)) return text;
  decoder ??= document.createElement('textarea');
  decoder.innerHTML = text.replace(/</g, '&lt;');
  return decoder.value;
};

const CITE = /(^|[^/\w&])#(\d+)\b/g;

/** Plain words, with `#12` as chips where such a card exists. */
function words(text: string, marks: readonly Mark[], known: Known): Node[] {
  const out: Node[] = [];
  const add = (part: string) => part && out.push(schema.text(part, marks));
  let last = 0;
  for (const match of text.matchAll(CITE)) {
    if (!known(Number(match[2]))) continue;
    const at = match.index + match[1]!.length;
    add(text.slice(last, at));
    out.push(N.reference.create({ href: `cite:${match[2]}` }, null, marks));
    last = at + match[2]!.length + 1;
  }
  add(text.slice(last));
  return out;
}

function chip(token: Tokens.Link, marks: readonly Mark[]): Node | null {
  const reference = referenceOf(token.href);
  if (!reference) return null;
  const written = token.tokens
    .map((part) => (part.type === 'escape' ? (part as Tokens.Escape).text : part.raw))
    .join('');
  const name = decodeLabel(written);
  // The sign is drawn by the chip.
  const sign = { tag: '#', team: '@' }[reference.kind as string];
  const label = sign && name.startsWith(sign) ? name.slice(1) : name;
  return N.reference.create({ href: token.href, label }, null, marks);
}

function inline(tokens: Token[], marks: readonly Mark[], known: Known): Node[] {
  const out: Node[] = [];
  const mark = (name: keyof typeof M, attrs?: object) => M[name].create(attrs).addToSet(marks);
  for (const token of tokens as (Tokens.Generic & { tokens?: Token[] })[]) {
    const inside = token.tokens ?? [];
    switch (token.type) {
      case 'text':
        if (inside.length) out.push(...inline(inside, marks, known));
        else out.push(...words(decode(token.text), marks, known));
        break;
      case 'escape':
        out.push(schema.text(token.text, marks));
        break;
      case 'strong':
      case 'em':
        out.push(...inline(inside, mark(token.type), known));
        break;
      case 'del':
        out.push(...inline(inside, mark('strike'), known));
        break;
      case 'codespan':
        if (token.text) out.push(schema.text(token.text, mark('code')));
        break;
      case 'br':
        out.push(N.hard_break.create());
        break;
      case 'checkbox':
        break;
      case 'image':
        out.push(
          N.image.create(
            { src: token.href, alt: token.text, title: token.title || null },
            null,
            marks,
          ),
        );
        break;
      case 'link': {
        const reference = chip(token as Tokens.Link, marks);
        const link = mark('link', { href: token.href, title: token.title || null });
        if (reference) {
          // Mentions once had an @ of their own before the link.
          const before = out.at(-1);
          if (token.href.startsWith('team:') && before?.text?.endsWith('@')) {
            out.pop();
            if (before.text !== '@') out.push(schema.text(before.text.slice(0, -1), before.marks));
          }
          out.push(reference);
        } else if (token.autolink) out.push(schema.text(token.text, link));
        else {
          const label = inline(inside, link, NONE);
          if (label.length) out.push(...label);
          else out.push(schema.text(token.raw, mark('source')));
        }
        break;
      }
      default:
        if (token.raw) out.push(schema.text(token.raw, mark('source')));
    }
  }
  return out;
}

const textIn = (text: string) => (text ? schema.text(text) : null);
const source = (raw: string) => N.source_block.create(null, textIn(raw.replace(/\n+$/, '')));

function block(token: Token, known: Known): Node {
  switch (token.type) {
    case 'paragraph':
    case 'text': {
      const { tokens, text } = token as Tokens.Paragraph;
      return N.paragraph.create(
        null,
        inline(tokens ?? [{ type: 'text', raw: text, text } as Token], [], known),
      );
    }
    case 'heading': {
      const { depth, tokens } = token as Tokens.Heading;
      return N.heading.create({ level: depth }, inline(tokens, [], known));
    }
    case 'code': {
      const { text, lang } = token as Tokens.Code;
      return N.code_block.create({ info: lang ?? '' }, textIn(text));
    }
    case 'blockquote':
      return N.blockquote.create(null, blocks((token as Tokens.Blockquote).tokens, known));
    case 'list': {
      const list = token as Tokens.List;
      const items = list.items.map((item) =>
        N.list_item.create(
          { checked: item.task ? Boolean(item.checked) : null },
          blocks(item.tokens, known),
        ),
      );
      const bullet = /^\s*(?:\d+)?([-*+.)])/.exec(list.raw)?.[1];
      const shared = { tight: !list.loose, marker: bullet ?? (list.ordered ? '.' : '-') };
      return list.ordered
        ? N.ordered_list.create({ ...shared, start: Number(list.start) }, items)
        : N.bullet_list.create(shared, items);
    }
    case 'hr':
      return N.horizontal_rule.create();
    default:
      return source(token.raw);
  }
}

/** Every place for blocks holds at least one. */
function blocks(tokens: Token[], known: Known): Node[] {
  const out = tokens
    .filter((token) => token.type !== 'space' && token.type !== 'checkbox')
    .map((token) => block(token, known));
  return out.length ? out : [N.paragraph.create()];
}

/** Written so that other text beside it would change what it is: code without
 *  its closing line, or code by indenting. */
function open(token: Token): boolean {
  if (token.type !== 'code') return false;
  const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1];
  return !fence || !new RegExp(`\\n {0,3}${fence}[\`~]*\\s*$`).test(token.raw);
}

export function parse(markdown: string, known: Known = NONE): Node {
  const text = markdown.replace(/\r\n?/g, '\n');
  const tokens = marked.lexer(text);
  const whole = tokens.map((token) => token.raw).join('') === text;
  const out: Node[] = [];
  let last: Source | undefined;
  for (const token of tokens) {
    if (token.type === 'space') {
      if (last) last.gap += token.raw;
      continue;
    }
    const node = block(token, known);
    if (last) last.next = node;
    last = undefined;
    if (whole) {
      const text = token.raw.replace(/\n+$/, '');
      last = { text, gap: token.raw.slice(text.length), before: out.at(-1), open: open(token) };
      sources.set(node, last);
    }
    out.push(node);
  }
  return N.doc.create(null, out.length ? out : [N.paragraph.create()]);
}
