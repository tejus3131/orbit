// Opening a text and saving it changes nothing, and editing one part leaves
// the others as they were written.
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';

import { parse } from './parse';
import { nodes as N, schema } from './schema';
import { serialize, shape } from './serialize';

const ID = '11111111-1111-4111-8111-111111111111';
const SAMPLES: Record<string, string> = {
  words: 'Just words',
  'two lines': 'one\ntwo',
  'a line break written with spaces': 'one  \ntwo\\\nthree',
  paragraphs: 'one\n\ntwo\n\n\n\nthree\n',
  'windows lines': 'one\r\ntwo\r\n\r\nthree',
  marks: 'a **bold** and *slanted* and _so_ __too__ and ~~gone~~ and `code`',
  'marks in marks': '**bold _both_ bold** ***all*** **[x](https://a.b)** [a **b** c](https://a.b)',
  headings: '# One\n\n## Two\n### Three\ntext\n\nUnder\n===\n\nLine\n---',
  bullets: '- a\n- b\n  - c\n    - d\n- e',
  'bullets, other signs': '* a\n* b\n\n+ c\n+ d',
  'loose list': '- a\n\n  more\n\n- b',
  numbers: '3. three\n4. four\n   1. inner\n5. five',
  'numbers with brackets': '1) a\n2) b',
  tasks: '- [ ] open\n- [x] done\n  - [ ] inner',
  'list with code': '- a\n  ```js\n  let x = 1;\n\n  x++;\n  ```\n- b',
  quote: '> a\n> b\n>\n> > c\n\nafter',
  'quote with a lazy line': '> a\nb',
  'quote with a list': '> - a\n> - b',
  fence: '```ts\nconst a = `b`;\n\n**not bold**\n```\n\nafter',
  'longer fence': '````\n```\ninner\n```\n````',
  'open fence': '```\nnever closed',
  tildes: '~~~\ncode\n~~~',
  'indented code': 'a\n\n    code\n\nb',
  table: '| a | b |\n|---|:-:|\n| 1 | **2** |\n\nafter',
  'table right after text': 'before\n\n| a |\n|---|\n| 1 |\nafter',
  html: '<details>\n<summary>x</summary>\n\nin **it**\n\n</details>',
  'html in a line': 'press <kbd>K</kbd> now<br>next',
  comment: 'a\n\n<!-- hidden -->\n\nb',
  image: '![A plan](https://a.b/c.png "Title") and ![](https://a.b/d.png)',
  video: 'https://www.youtube.com/watch?v=abc123\n\nhttps://vimeo.com/1234',
  links: '[a](https://a.b) <https://c.d> https://e.f/g_h_i www.x.y me@x.y [t](https://a.b "T")',
  'link by name': 'see [this][1]\n\n[1]: https://a.b "T"',
  rule: 'a\n\n---\n\nb\n\n***',
  escapes: '\\*not\\* \\_so\\_ 1\\. \\# &amp; &lt;b&gt; \\[x\\]',
  'loose signs': '2 * 3 * 4 = 24 and snake_case_name and a < b & c [ ] { } ~5',
  mentions: `[Mia](team:${ID}) and [All](all:everyone) in [#design](tag:${ID})`,
  'old mention': `hi @[Mia](team:${ID})!`,
  'cards and boards': `[Roadmap › Plan](card:${ID}) [Roadmap](board:${ID}?m=${ID}) #12 #99`,
  'messages and comments': `[Mia: hello](message:${ID}) [Bob: hi](comment:${ID})`,
  'names with brackets': `[&#91;Q1&#93; Plan](board:${ID}) [\\[Q1\\] Plan](board:${ID}) [[Q1] Plan](board:${ID})`,
  spaces: '\n\n  a\n\n   b   \n\n',
  emoji: 'ship it 🚀 **now 🎉**',
  report:
    '## Done\n\n1. **Parser** — see #12\n   - `parse.ts`\n   - tests\n2. *Later*\n\n> note\n\n```sh\npnpm test\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
};
const known = (number: number) => number === 12;
const look = (doc: Node) => JSON.stringify(shape(doc));

/** The same text as if every part of it had just been typed. */
const afresh = (doc: Node): Node => schema.nodeFromJSON(doc.toJSON());

describe.each(Object.entries(SAMPLES))('%s', (_name, text) => {
  it('is saved as it was written', () => {
    const lines = text.replace(/\r\n/g, '\n');
    // Empty lines before the first word are the one thing that goes.
    expect(serialize(parse(text, known))).toBe(lines.replace(/^\n+/, ''));
  });

  it('means the same when every part is written anew', () => {
    const doc = parse(text, known);
    const again = serialize(afresh(doc));
    expect(look(parse(again, known))).toBe(look(doc));
    // And from then on it stays as it is.
    expect(serialize(afresh(parse(again, known)))).toBe(again);
  });

  it('keeps every part when words are added before and after', () => {
    const doc = parse(text, known);
    const word = N.paragraph.create(null, schema.text('new'));
    const edited = doc.copy(doc.content.addToStart(word).addToEnd(word));
    const saved = serialize(edited);
    expect(saved.startsWith('new\n\n')).toBe(true);
    expect(saved.endsWith('\n\nnew')).toBe(true);
    if (!text.startsWith('```\nnever') && !text.startsWith('\n'))
      expect(saved).toContain(text.replace(/\r\n/g, '\n').trimEnd());
    expect(look(parse(saved, known))).toBe(look(edited));
  });
});

const paragraph = (...parts: (string | [string, ...string[]])[]) =>
  schema.node('doc', null, [
    N.paragraph.create(
      null,
      parts.map((part) =>
        typeof part === 'string'
          ? schema.text(part)
          : schema.text(
              part[0],
              part.slice(1).map((name) => schema.mark(name)),
            ),
      ),
    ),
  ]);

describe('typed words mean only themselves', () => {
  it.each([
    ['*stars* and **more**', '\\*stars\\* and \\*\\*more\\*\\*'],
    ['# not a heading', '\\# not a heading'],
    ['- not a list', '\\- not a list'],
    ['1. not a list', '1\\. not a list'],
    ['> not a quote', '\\> not a quote'],
    ['---', '\\---'],
    ['<b>x</b>', '\\<b>x\\</b>'],
    ['[a](https://b.c)', undefined],
    ['`tick', '`tick'],
    ['&amp;', '&amp;amp;'],
    ['snake_case and 2 * 3', 'snake_case and 2 * 3'],
    ['C:\\dir\\file', 'C:\\dir\\file'],
    ['#12 stays a number', '#12 stays a number'],
    ['see https://a.b/c_d_e', 'see https://a.b/c_d_e'],
    ['```', undefined],
    ['*a* https://a.b/x_y_', undefined],
  ])('%s', (typed, saved) => {
    const doc = paragraph(typed);
    const text = serialize(doc);
    if (saved !== undefined) expect(text).toBe(saved);
    expect(look(parse(text))).toBe(look(doc));
  });

  it.each([
    [[['bold ', 'strong'], 'then'], '**bold** then'],
    [['a', ['b', 'strong'], 'c'], 'a**b**c'],
    [['a', ['b', 'em'], 'c'], 'a*b*c'],
    [[['a', 'em']], '_a_'],
    [[['"x"', 'strong'], 'y'], undefined],
    [['y', ['(x)', 'strong', 'em'], 'z'], undefined],
    [
      [
        ['a ', 'strong'],
        ['b', 'strong', 'em'],
        [' c', 'em'],
      ],
      undefined,
    ],
    [[['a`b', 'code']], '``a`b``'],
    [[['`', 'code']], '`` ` ``'],
  ] as [Parameters<typeof paragraph>, string | undefined][])('marks %#', (parts, saved) => {
    const doc = paragraph(...parts);
    const text = serialize(doc);
    if (saved !== undefined) expect(text).toBe(saved);
    expect(look(parse(text))).toBe(look(doc));
  });
});

it('any mix of words, signs and marks comes back the same', () => {
  let seed = 7;
  const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const PARTS = ['word', ' ', '*', '_', '`', '[', ']', '(', ')', '#', '-', '1.', '>', '"', '\\'];
  const MORE = ['<', '&', '~~', '!', 'é', '|', ' two ', '.', '~', '=', ':', '&amp;', '+'];
  const MARKS = ['strong', 'em', 'strike', 'code'];
  let changed = 0;
  const lost: string[] = [];
  for (let round = 0; round < 3000; round++) {
    const parts = Array.from({ length: 1 + next(5) }, () => {
      const text = Array.from({ length: 1 + next(4) }, () => {
        const all = [...PARTS, ...MORE];
        return all[next(all.length)]!;
      }).join('');
      const names = MARKS.filter(() => next(5) === 0);
      return [text, ...names] as [string, ...string[]];
    });
    const doc = paragraph(...parts);
    const text = serialize(doc);
    if (!text) continue;
    if (look(parse(text)) !== look(doc)) changed++;
    const words = (one: Node) => one.textContent.replace(/\s+/g, ' ').trim();
    if (words(parse(text)) !== words(doc)) lost.push(`${JSON.stringify(parts)} → ${text}`);
  }
  expect(lost).toEqual([]);
  // Signs and formats without a space between them that Markdown has no way to
  // write: the words stay, the format goes.
  expect(changed).toBeLessThan(30);
});
