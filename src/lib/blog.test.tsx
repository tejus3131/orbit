// A new post is one file, but three things must come with it: its sitemap
// line, its social card (`node scripts/generate-assets.mjs`) and a feed entry.
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import { parsePost } from '../../vite-blog-plugin';
import { GET } from '../routes/blog/rss.xml';
import { postPath, posts } from './blog';

test('every post is in the sitemap and the feed and has a social card', async () => {
  const sitemap = readFileSync('public/sitemap.xml', 'utf8');
  const feed = await GET().text();
  expect(posts.length).toBeGreaterThan(0);
  for (const post of posts) {
    expect(sitemap).toContain(`${postPath(post.slug)}</loc>`);
    expect(feed).toContain(`${postPath(post.slug)}</link>`);
    expect(existsSync(`public/og/blog/${post.slug}.png`)).toBe(true);
    expect(existsSync(`public/blog/${post.slug}.webp`)).toBe(true);
    expect(post.minutes).toBeGreaterThan(0);
  }
});

test('a post without its frontmatter fails the build', () => {
  expect(() => parsePost('# hi', 'x.md')).toThrow(/frontmatter/);
  expect(() => parsePost('---\ntitle: A\n---\nbody', 'x.md')).toThrow(/"description"/);
});
