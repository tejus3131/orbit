// A panel in an AI app shows text as it is, so names of people and files have
// to be taken out of their links first. The page is one string: the function is
// read out of it, as the browser gets it.
import { describe, expect, it } from 'vitest';

import { PANEL_HTML } from '../../supabase/functions/mcp/panel-page';

const source = /const readable = ([\s\S]*?\);)\n/.exec(PANEL_HTML)![1]!;
// eslint-disable-next-line no-new-func
const readable = new Function(`return ${source}`)() as (text?: string) => string;
const ID = '5eed0000-0000-4000-8000-000000000001';

describe('names in a panel', () => {
  it('is part of a page whose script can be read', () => {
    const start = PANEL_HTML.indexOf('<script>') + '<script>'.length;
    const script = PANEL_HTML.slice(start, PANEL_HTML.indexOf('</script>', start));
    expect(script.length).toBeGreaterThan(1000);
    expect(() => new Function(script)).not.toThrow();
  });
  it('shows people, cards and files by name', () => {
    expect(readable(`[Ada](team:${ID}) see [Fix login](card:${ID})\n[shot.png](file:${ID})`)).toBe(
      '@Ada see Fix login\nFile: shot.png',
    );
    expect(readable('[All](all:everyone)')).toBe('@All');
  });
  it('writes brackets in a name as they are', () => {
    expect(readable(`[&#91;Q1&#93; Plan](board:${ID})`)).toBe('[Q1] Plan');
  });
  it('leaves web links, other text and nothing alone', () => {
    expect(readable('[x](https://a.test) a[0](b)')).toBe('[x](https://a.test) a[0](b)');
    expect(readable(undefined)).toBe('');
  });
});
