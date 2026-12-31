import { describe, expect, it, vi } from 'vitest';

import { publicAddress, readPage } from './read';
import { pageWords } from './words';

const ZONE = 'ours.dev';
const html = (body: string | Uint8Array, init: ResponseInit = {}) =>
  new Response(body as BodyInit, { headers: { 'content-type': 'text/html' }, ...init });
const to = (location: string) => new Response(null, { status: 302, headers: { location } });
const opens = (...answers: Response[]) => {
  const open = vi.fn<typeof fetch>();
  for (const answer of answers) open.mockResolvedValueOnce(answer);
  return open;
};

describe('publicAddress', () => {
  it.each([
    'https://example.com/a?b=1',
    'http://news.example.co.uk',
    'https://notours.dev/',
    'https://ours.dev.example.com/',
  ])('reads %s', (address) => expect(publicAddress(address, ZONE)).not.toBeNull());

  it.each([
    'ftp://example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://example.com:8443/',
    'https://me:secret@example.com/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://localhost/',
    'http://localhost./',
    'http://router/',
    'http://db.internal/',
    'http://printer.local./',
    'https://ours.dev/',
    'https://ours.dev./',
    'https://preview.OURS.dev/w/1',
    `https://example.com/${'a'.repeat(2100)}`,
    'not an address',
  ])('refuses %s', (address) => expect(publicAddress(address, ZONE)).toBeNull());

  it('drops the part that is only for the browser', () =>
    expect(publicAddress('https://example.com/#secret', ZONE)?.href).toBe('https://example.com/'));
});

describe('readPage', () => {
  it('never opens an address it refuses', async () => {
    const open = opens();
    expect(await readPage('http://10.0.0.1/', ZONE, open)).toEqual({
      outcome: 'refused-address',
      page: null,
    });
    expect(open).not.toHaveBeenCalled();
  });

  it('follows a step to another public page, without credentials', async () => {
    const open = opens(to('/new'), html('<title>Moved here</title>'));
    const { page } = await readPage('https://www.example.com/old', ZONE, open);
    expect(page).toEqual({ site: 'example.com', title: 'Moved here', description: '' });
    expect(open.mock.calls.map(([address]) => address)).toEqual([
      'https://www.example.com/old',
      'https://www.example.com/new',
    ]);
    for (const [, init] of open.mock.calls) {
      expect(init?.redirect).toBe('manual');
      expect(Object.keys(init?.headers ?? {})).toEqual(['Accept', 'User-Agent']);
    }
  });

  it.each([
    'http://169.254.169.254/',
    'http://localhost/',
    'https://preview.ours.dev/',
    'file:///x',
  ])('does not follow a step to %s', async (address) => {
    const open = opens(to(address));
    expect((await readPage('https://example.com/', ZONE, open)).outcome).toBe('refused-step');
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('gives up on a page that only sends on', async () => {
    const open = vi.fn<typeof fetch>(async () => to('https://example.com/again'));
    expect((await readPage('https://example.com/', ZONE, open)).outcome).toBe('steps');
    expect(open).toHaveBeenCalledTimes(4);
  });

  it.each([
    [html('no', { status: 530 }), 'status-530'],
    [new Response('{}', { headers: { 'content-type': 'application/json' } }), 'not-a-page'],
    [html('<p>nothing said</p>'), 'no-words'],
  ])('says why there is nothing to show', async (answer, outcome) =>
    expect(await readPage('https://example.com/', ZONE, opens(answer))).toEqual({
      outcome,
      page: null,
    }),
  );

  it('answers when the site does not', async () => {
    const open = vi.fn<typeof fetch>().mockRejectedValue(new Error('gone'));
    expect((await readPage('https://example.com/', ZONE, open)).outcome).toBe('failed');
  });

  it('stops at the end of the head', async () => {
    let pulled = 0;
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      pull(control) {
        pulled += 1;
        control.enqueue(encoder.encode(pulled === 1 ? '<title>Long</title></he' : 'ad>more'));
      },
    });
    const { page } = await readPage('https://example.com/', ZONE, opens(html(body as never)));
    expect(page?.title).toBe('Long');
    expect(pulled).toBeLessThan(5);
  });

  it('uses no more than its share of one huge piece', async () => {
    const late = new TextEncoder().encode(`${' '.repeat(600 * 1024)}<title>Too far</title>`);
    expect((await readPage('https://example.com/', ZONE, opens(html(late)))).outcome).toBe(
      'no-words',
    );
  });

  it('reads the letters the page was written in', async () => {
    const bytes = new Uint8Array([...'<title>caf'].map((c) => c.charCodeAt(0)).concat(0xe9));
    const answer = html(bytes, { headers: { 'content-type': 'text/html; charset=iso-8859-1' } });
    expect((await readPage('https://example.com/', ZONE, opens(answer))).page?.title).toBe('café');
  });
});

describe('pageWords', () => {
  const read = (page: string) => pageWords(page, 'www.example.com');

  it('prefers what the page says for this purpose', () =>
    expect(
      read(
        `<title>Plain</title><META content='A > B' property=og:title>
         <meta name="description" content="Second"><meta property="og:description" content="First"/>
         <meta property="og:site_name" content="The &amp; Site">`,
      ),
    ).toEqual({ site: 'The & Site', title: 'A > B', description: 'First' }));

  it('makes one plain line of it', () => {
    const page = read('<title>\n &lt;b&gt;Hi&#33;&#x202e;\u200b  there </title>');
    expect(page).toEqual({ site: 'example.com', title: '<b>Hi! there', description: '' });
    expect(read(`<title>${'long '.repeat(60)}</title>`)?.title).toHaveLength(140);
  });

  // Each of these made a pattern go back over the page again and again.
  it.each([
    '<meta ',
    '<meta a="',
    "<meta a='x' ",
    '<meta a=',
    '<meta a',
    '<title ',
    '<title>',
    'a = ',
    '& ',
    '&#x',
    '<',
  ])('stays quick on a page full of %j', (piece) => {
    const page = `<title>x</title><meta name=description content="${'&#x '.repeat(900)}">${piece.repeat(
      Math.ceil((512 * 1024) / piece.length),
    )}`;
    const started = performance.now();
    read(page);
    expect(performance.now() - started).toBeLessThan(150);
  });
});
