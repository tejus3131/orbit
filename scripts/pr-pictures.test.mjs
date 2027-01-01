import { describe, expect, it } from 'vitest';

import { markdown, problem } from './pr-pictures.mjs';

describe('pictures for a pull request', () => {
  it('takes pictures only, each name once', () => {
    expect(problem('12', ['a/one.png', 'b/two.JPG'])).toBeNull();
    expect(problem('12', [])).toMatch(/^Use/);
    expect(problem('one', ['a.png'])).toMatch(/^Use/);
    expect(problem('12', ['.env'])).toMatch(/not a picture/);
    expect(problem('12', ['a/one.png', 'b/one.png'])).toMatch(/Two files/);
  });
  it('links to the commit, never to a branch', () => {
    expect(markdown('o/r', 'abc', '12', ['dark mode.png'])).toBe(
      '![dark mode](https://github.com/o/r/blob/abc/12/dark%20mode.png?raw=true)',
    );
  });
});
