import { expect, it } from 'vitest';

import { fileSize, joinFiles, refusal, splitFiles } from './file-refs';

const id = '5eed0000-0000-4000-8000-00000000000a';
const other = '5eed0000-0000-4000-8000-00000000000b';

it('takes files out of a message and puts them back', () => {
  const files = [
    { id, name: 'plan.pdf' },
    { id: other, name: 'a photo.webp' },
  ];
  const body = joinFiles('Look at **this**', files);
  expect(body).toBe(`Look at **this**\n\n[plan.pdf](file:${id})\n[a photo.webp](file:${other})`);
  expect(splitFiles(body)).toEqual({ text: 'Look at **this**', files });
  expect(splitFiles(joinFiles('', files))).toEqual({ text: '', files });
  expect(joinFiles(' only words ', [])).toBe('only words');
});

it('leaves other links alone', () => {
  const body = `[Mia](team:${id}) and [x](https://a.test) and [y](file:nope)`;
  expect(splitFiles(body)).toEqual({ text: body, files: [] });
});

it('says why a file cannot be added', () => {
  const file = (type: string, mb: number) => ({ type, size: mb * 1024 * 1024, name: 'it' });
  expect(refusal(file('image/png', 10))).toBeNull();
  expect(refusal(file('application/pdf', 11))).toContain('10 MB');
  expect(refusal(file('video/mp4', 25))).toBeNull();
  expect(refusal(file('audio/mpeg', 26))).toContain('25 MB');
  expect(refusal(file('image/svg+xml', 1))).toContain('only images');
  expect([fileSize(10), fileSize(300 * 1024), fileSize(1.5 * 1024 * 1024)]).toEqual([
    '1 KB',
    '300 KB',
    '1.5 MB',
  ]);
});
