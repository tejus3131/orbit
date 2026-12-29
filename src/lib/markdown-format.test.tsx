import { expect, it } from 'vitest';

import { format, type Format } from './markdown-format';

/** `|` marks the selection, before and after. */
function run(marked: string, kind: Format): string {
  const start = marked.indexOf('|');
  const end = marked.lastIndexOf('|') - (marked.lastIndexOf('|') > start ? 1 : 0);
  let text = marked.replaceAll('|', '');
  const done = format(text, start, end, kind);
  for (const edit of [...done.edits].reverse())
    text = text.slice(0, edit.from) + edit.text + text.slice(edit.to);
  const mark = done.start === done.end ? '' : '|';
  return `${text.slice(0, done.start)}|${text.slice(done.start, done.end)}${mark}${text.slice(done.end)}`;
}

it.each<[Format, string, string]>([
  ['bold', 'a |word| b', 'a **|word|** b'],
  ['bold', 'a **|word|** b', 'a |word| b'],
  ['italic', 'a |', 'a _|_'],
  ['code', '|x|', '`|x|`'],
  ['code', 'so |a\nb| c', 'so \n```\n|a\nb|\n```\n c'],
  ['link', 'see |this|', 'see [this](|https://|)'],
  ['link', '|', '[|](https://)'],
  ['heading', 'one\ntw|o', 'one\n### tw|o'],
  ['heading', '# T|', 'T|'],
  ['quote', '|a\nb|', '> |a\n> b|'],
  ['quote', '> |a\n> b|', '|a\nb|'],
  ['bullets', 'x\n|a\n- b|\ny', 'x\n- |a\n- b|\ny'],
  ['numbers', '|a\nb|', '1. |a\n2. b|'],
  ['bullets', '|', '- |'],
])('%s: %j', (kind, before, after) => {
  expect(run(before, kind)).toBe(after);
});
