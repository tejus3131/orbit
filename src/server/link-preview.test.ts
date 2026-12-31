import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { mayAsk, parsePreview, publicAddress, readPreview } from './link-preview';

afterEach(() => vi.unstubAllGlobals());

it('goes to public web addresses only', () => {
  for (const good of ['https://example.com/a?b=1', 'http://sub.example.co.uk'])
    expect(publicAddress(good)?.href, good).toBeTruthy();
  for (const bad of [
    'http://localhost/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://router.local/',
    'http://db.internal/',
    'http://intranet/',
    'https://example.com:8443/',
    'https://me:secret@example.com/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'nonsense',
  ])
    expect(publicAddress(bad), bad).toBeNull();
});

const page = new URL('https://www.example.com/post/1');

it('reads what a page says about itself', () => {
  expect(
    parsePreview(
      `<head><title>Not this</title>
       <meta property="og:title" content="Tom &amp; Jerry&#39;s &#x201C;day&#x201D;">
       <meta content='A line' name=description><meta property=og:image content=/a.png></head>`,
      page,
    ),
  ).toEqual({
    url: page.href,
    site: 'example.com',
    title: "Tom & Jerry's “day”",
    description: 'A line',
    image: 'https://www.example.com/a.png',
  });
});

it('takes the title alone, and nothing without one', () => {
  expect(parsePreview('<title>Only\n  this</title>', page)).toMatchObject({
    title: 'Only this',
    description: '',
    image: null,
  });
  expect(parsePreview('<p>hello</p>', page)).toBeNull();
  const inner = '<title>a</title><meta property="og:image" content="http://10.0.0.1/x.png">';
  expect(parsePreview(inner, page)?.image).toBeNull();
});

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } });

it('follows a redirect, but never into a private place', async () => {
  const fetched = vi.fn(async (url: string) =>
    url.endsWith('/in')
      ? new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })
      : url.endsWith('/go')
        ? new Response(null, { status: 301, headers: { location: '/there' } })
        : html('<title>There</title>'),
  );
  vi.stubGlobal('fetch', fetched);
  expect(await readPreview('https://example.com/go', 'orbit.test')).toMatchObject({
    title: 'There',
    url: 'https://example.com/go',
  });
  expect(await readPreview('https://example.com/in', 'orbit.test')).toBeNull();
  expect(fetched).toHaveBeenCalledTimes(3);
  expect(await readPreview('https://example.com/x', 'example.com')).toBeNull();
  expect(fetched).toHaveBeenCalledTimes(3);
});

it('says nothing for a file, an error or no answer', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/down')) throw new Error('down');
    return url.endsWith('/pdf')
      ? new Response('x', { headers: { 'content-type': 'application/pdf' } })
      : new Response('no', { status: 404 });
  });
  for (const end of ['down', 'pdf', 'gone'])
    expect(await readPreview(`https://example.com/${end}`, 'orbit.test')).toBeNull();
});

it('stops a person who asks too much', () => {
  const now = 1_800_000_000_000;
  const answers = Array.from({ length: 61 }, () => mayAsk('one', now));
  expect(answers.filter(Boolean)).toHaveLength(60);
  expect(mayAsk('two', now)).toBe(true);
  expect(mayAsk('one', now + 60_000)).toBe(true);
});
