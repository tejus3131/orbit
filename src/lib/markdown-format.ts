// What the formatting buttons do to Markdown text, as small edits rather than
// a new text, so that undo and the chips in the box survive.
export type Format =
  'heading' | 'bold' | 'italic' | 'quote' | 'code' | 'link' | 'bullets' | 'numbers';

/** Replace `from`–`to` by `text`. Positions are those of the text before. */
export type Edit = { from: number; to: number; text: string };

/** The edits in order, and what is selected afterwards. */
export type Formatted = { edits: Edit[]; start: number; end: number };

const MARKS = { bold: '**', italic: '_', code: '`' } as const;
const LINES = {
  heading: { prefix: '### ', present: /^#{1,6} / },
  quote: { prefix: '> ', present: /^> / },
  bullets: { prefix: '- ', present: /^[-*] / },
  numbers: { prefix: '1. ', present: /^\d+\. / },
} as const;

/** Using a format on what already has it takes it away. */
export function format(text: string, start: number, end: number, kind: Format): Formatted {
  const selected = text.slice(start, end);
  if (kind === 'link') {
    const edits = [
      { from: start, to: start, text: '[' },
      { from: end, to: end, text: '](https://)' },
    ];
    // With words selected the address is what is missing; without, the words.
    const address = end + 3;
    return selected
      ? { edits, start: address, end: address + 'https://'.length }
      : { edits, start: start + 1, end: start + 1 };
  }

  if (kind === 'code' && selected.includes('\n')) {
    const open = start > 0 && text[start - 1] !== '\n' ? '\n```\n' : '```\n';
    const close = end < text.length && text[end] !== '\n' ? '\n```\n' : '\n```';
    return {
      edits: [
        { from: start, to: start, text: open },
        { from: end, to: end, text: close },
      ],
      start: start + open.length,
      end: end + open.length,
    };
  }

  if (kind === 'bold' || kind === 'italic' || kind === 'code') {
    const mark = MARKS[kind];
    const size = mark.length;
    if (start >= size && text.slice(start - size, start) === mark && text.startsWith(mark, end)) {
      return {
        edits: [
          { from: start - size, to: start, text: '' },
          { from: end, to: end + size, text: '' },
        ],
        start: start - size,
        end: end - size,
      };
    }
    return {
      edits: [
        { from: start, to: start, text: mark },
        { from: end, to: end, text: mark },
      ],
      start: start + size,
      end: end + size,
    };
  }

  const { prefix, present } = LINES[kind];
  const first = text.lastIndexOf('\n', start - 1) + 1;
  const lines: { at: number; line: string }[] = [];
  let at = first;
  for (const line of text.slice(first, Math.max(end, first)).split('\n')) {
    // The whole line, also past the end of the selection.
    const stop = text.indexOf('\n', at);
    lines.push({ at, line: text.slice(at, stop < 0 ? undefined : stop) });
    at += line.length + 1;
  }
  const remove = lines.every(({ line }) => present.test(line));
  const edits = lines.map(({ at: from, line }, index) => {
    const had = line.match(present)?.[0].length ?? 0;
    const add = remove ? '' : kind === 'numbers' ? `${index + 1}. ` : prefix;
    return { from, to: from + had, text: add };
  });
  const grown = edits.map(({ from, to, text: add }) => add.length - (to - from));
  return {
    edits,
    start: Math.max(first, start + grown[0]!),
    end: Math.max(first, end + grown.reduce((sum, by) => sum + by, 0)),
  };
}
