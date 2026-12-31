import { expect, it } from 'vitest';

import { previewLinks } from './preview-links';

const of = (body: string) => previewLinks(body, 'orbit.test');

it('takes the first two addresses, each once', () => {
  expect(of('a https://a.test/1 https://a.test/1, https://b.test/2. https://c.test')).toEqual([
    'https://a.test/1',
    'https://b.test/2',
  ]);
});
it('knows where an address ends', () => {
  expect(of('[words](https://a.test/x) (see https://b.test/w_(film))!')).toEqual([
    'https://a.test/x',
    'https://b.test/w_(film)',
  ]);
});
it('leaves out code, pictures, videos and our own pages', () => {
  expect(
    of(
      '`https://a.test` ![p](https://a.test/p.png) https://youtu.be/x https://orbit.test/b/1\n```\nhttps://a.test\n```',
    ),
  ).toEqual([]);
});
