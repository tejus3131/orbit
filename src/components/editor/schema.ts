// What the text box can hold: the parts of Markdown that Orbit shows. What it
// cannot draw (tables, HTML, link definitions) stays as its own source text.
import { Fragment, Schema, type DOMOutputSpec, type Node } from 'prosemirror-model';

import { REFERENCE_KINDS, referenceOf } from '../../lib/reference-kinds';
import { isSafeAddress } from './address';

const element = (dom: HTMLElement | string): HTMLElement => dom as HTMLElement;

/** The kind and id of a chip. */
export function chipOf(node: Node) {
  const href = node.attrs.href as string;
  return href.startsWith('cite:')
    ? { kind: 'cite' as const, id: href.slice(5) }
    : /^https?:/.test(href)
      ? { kind: 'place' as const, id: href }
      : referenceOf(href)!;
}

/** What a chip says when nobody knows a newer name. */
export function writtenName(node: Node): string {
  const { kind, id } = chipOf(node);
  return `${REFERENCE_KINDS[kind].prefix}${kind === 'cite' ? id : node.attrs.label}`;
}

/** Copied from a sent message: its chips carry the id in an attribute. */
const sentChip = (attribute: string, kind: string) => ({
  tag: `span[${attribute}]`,
  getAttrs: (dom: HTMLElement) => {
    const href = `${kind}:${dom.getAttribute(attribute)}`;
    if (kind !== 'cite' && !referenceOf(href)) return false;
    return { href, label: (dom.textContent ?? '').replace(/^[@#]/, '') };
  },
});

/** A table from a web page or a spreadsheet, as Markdown. */
function tableSource(table: HTMLElement): string {
  const rows = [...table.querySelectorAll('tr')].map((row) =>
    [...row.querySelectorAll('th,td')].map((cell) =>
      (cell.textContent ?? '').trim().replace(/\s+/g, ' ').replace(/[\\|]/g, '\\$&'),
    ),
  );
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, at) => cells[at] ?? '').join(' | ')} |`;
  const [head = [], ...body] = rows;
  return [line(head), line(Array<string>(width).fill('---')), ...body.map(line)].join('\n');
}

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      defining: true,
      attrs: { level: { default: 3 } },
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
    blockquote: {
      group: 'block',
      content: 'block+',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    },
    bullet_list: {
      group: 'block',
      content: 'list_item+',
      attrs: { tight: { default: true }, marker: { default: '-' } },
      parseDOM: [{ tag: 'ul' }],
      toDOM: () => ['ul', 0],
    },
    ordered_list: {
      group: 'block',
      content: 'list_item+',
      attrs: { tight: { default: true }, marker: { default: '.' }, start: { default: 1 } },
      parseDOM: [
        { tag: 'ol', getAttrs: (dom) => ({ start: Number(dom.getAttribute('start') ?? 1) || 1 }) },
      ],
      toDOM: (node) =>
        node.attrs.start === 1 ? ['ol', 0] : ['ol', { start: node.attrs.start }, 0],
    },
    list_item: {
      content: 'block+',
      defining: true,
      /** true or false for a task, null for an ordinary item. */
      attrs: { checked: { default: null } },
      parseDOM: [{ tag: 'li' }],
      toDOM: (node) =>
        node.attrs.checked === null
          ? ['li', 0]
          : ['li', { 'data-task': node.attrs.checked ? 'done' : 'open' }, 0],
    },
    code_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      attrs: { info: { default: '' } },
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
      toDOM: () => ['pre', { spellcheck: 'false' }, ['code', 0]],
    },
    /** Markdown the box does not draw, shown and kept as it was written. */
    source_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      parseDOM: [
        { tag: 'pre[data-source]', preserveWhitespace: 'full', priority: 60 },
        {
          tag: 'table',
          getContent: (dom, to) => Fragment.from(to.text(tableSource(dom as HTMLElement))),
        },
      ],
      toDOM: () => ['pre', { 'data-source': '', spellcheck: 'false' }, ['code', 0]],
    },
    horizontal_rule: { group: 'block', parseDOM: [{ tag: 'hr' }], toDOM: () => ['hr'] },
    text: { group: 'inline' },
    hard_break: {
      group: 'inline',
      inline: true,
      selectable: false,
      linebreakReplacement: true,
      leafText: () => '\n',
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    reference: {
      group: 'inline',
      inline: true,
      atom: true,
      draggable: false,
      attrs: { href: {}, label: { default: '' } },
      leafText: writtenName,
      parseDOM: [
        {
          tag: 'span[data-ref]',
          priority: 60,
          getAttrs: (dom) => ({
            href: dom.getAttribute('data-ref'),
            label: dom.getAttribute('data-label') ?? '',
          }),
        },
        sentChip('data-team-id', 'team'),
        sentChip('data-tag-id', 'tag'),
        sentChip('data-card-id', 'card'),
        sentChip('data-board-id', 'board'),
        sentChip('data-card-ref', 'cite'),
      ],
      toDOM: (node): DOMOutputSpec => [
        'span',
        {
          class: REFERENCE_KINDS[chipOf(node).kind].chip,
          'data-ref': node.attrs.href,
          'data-label': node.attrs.label,
        },
        writtenName(node),
      ],
    },
    image: {
      group: 'inline',
      inline: true,
      attrs: { src: {}, alt: { default: '' }, title: { default: null } },
      leafText: (node) => node.attrs.alt || node.attrs.src,
      // Only our own: pictures of a pasted web page stay behind.
      parseDOM: [
        {
          tag: 'img[data-orb-image]',
          getAttrs: (dom) => ({
            src: dom.getAttribute('src'),
            alt: dom.getAttribute('data-alt') ?? '',
            title: dom.getAttribute('title'),
          }),
        },
      ],
      toDOM: (node) => [
        'img',
        {
          'data-orb-image': '',
          'data-alt': node.attrs.alt,
          src: node.attrs.src,
          alt: node.attrs.alt || node.attrs.src,
          ...(node.attrs.title ? { title: node.attrs.title } : {}),
        },
      ],
    },
  },
  marks: {
    link: {
      inclusive: false,
      attrs: { href: {}, title: { default: null } },
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (dom) => {
            const href = element(dom).getAttribute('href') ?? '';
            return isSafeAddress(href) ? { href, title: dom.getAttribute('title') } : false;
          },
        },
      ],
      toDOM: (mark) => [
        'a',
        isSafeAddress(mark.attrs.href)
          ? { href: mark.attrs.href, title: mark.attrs.title ?? mark.attrs.href }
          : { title: mark.attrs.href },
        0,
      ],
    },
    strong: {
      parseDOM: [
        { tag: 'strong' },
        // Google Docs wraps everything in a <b> that is not bold.
        { tag: 'b', getAttrs: (dom) => dom.style.fontWeight !== 'normal' && null },
        { style: 'font-weight=400', clearMark: (mark) => mark.type.name === 'strong' },
        {
          style: 'font-weight',
          getAttrs: (value) => /^(bold(er)?|[6-9]\d{2})$/.test(value as string) && null,
        },
      ],
      toDOM: () => ['strong', 0],
    },
    em: {
      parseDOM: [{ tag: 'em' }, { tag: 'i' }, { style: 'font-style=italic' }],
      toDOM: () => ['em', 0],
    },
    strike: {
      parseDOM: [
        { tag: 'del' },
        { tag: 's' },
        { tag: 'strike' },
        { style: 'text-decoration=line-through' },
      ],
      toDOM: () => ['del', 0],
    },
    code: {
      code: true,
      parseDOM: [{ tag: 'code' }],
      toDOM: () => ['code', { spellcheck: 'false' }, 0],
    },
    /** HTML inside a line, kept as it was written. */
    source: {
      code: true,
      inclusive: false,
      excludes: '_',
      parseDOM: [{ tag: 'code[data-source]', priority: 60 }],
      toDOM: () => ['code', { 'data-source': '', spellcheck: 'false' }, 0],
    },
  },
});

export const { nodes, marks } = schema;
