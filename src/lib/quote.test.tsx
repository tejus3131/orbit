import { describe, expect, it } from 'vitest';

import { excerptOf } from './excerpt';
import { quoteOf, sameQuote } from './quote';

const original = { id: 'm1', body: 'hello', author: 'Mia', author_id: 'u1' };

describe('quoteOf', () => {
  it('shows the text, and none of a deleted message', () => {
    expect(quoteOf(original)).toMatchObject({ body: 'hello', deleted: false });
    expect(quoteOf({ ...original, deleted_at: '2026-12-31T00:00:00Z' })).toMatchObject({
      body: '',
      deleted: true,
    });
  });

  it('compares by value: a fresh copy of the same quote is no change', () => {
    expect(sameQuote(quoteOf(original), quoteOf({ ...original }))).toBe(true);
    expect(sameQuote(quoteOf(original), quoteOf({ ...original, body: 'edited' }))).toBe(false);
    expect(sameQuote(undefined, null)).toBe(true);
    expect(sameQuote(quoteOf(original), null)).toBe(false);
  });
});

describe('excerptOf', () => {
  it('is one plain line', () => {
    expect(excerptOf('## Plan\n\n- **first** thing\n- `second`\n\n> said')).toBe(
      'Plan first thing second said',
    );
    expect(excerptOf('```ts\nconst a = 1\n```')).toBe('const a = 1');
  });

  it('names people as they are called now', () => {
    const text = 'ask [Mia &#91;ops&#93;](team:t1) and [All](all:everyone) about [#perf](tag:x)';
    expect(excerptOf(text)).toBe('ask @Mia [ops] and @All about #perf');
    expect(excerptOf(text, (id) => (id === 't1' ? 'Mia Two' : undefined))).toContain('@Mia Two');
  });

  it('drops a link the cut went through, and stays short', () => {
    expect(excerptOf('see [Fix login](card:33333333-33')).toBe('see');
    expect(excerptOf('see [Fix lo')).toBe('see');
    expect(excerptOf('x '.repeat(500)).length).toBeLessThanOrEqual(160);
  });
});
