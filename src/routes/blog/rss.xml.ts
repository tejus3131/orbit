// The feed: the same posts as /blog, as RSS 2.0.
import { posts, postPath, BLOG } from '../../lib/blog';
import { brand } from '../../lib/brand';

const escape = (text: string) => text.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);

export function GET() {
  const url = (path: string) => `${brand.url.replace(/\/+$/, '')}${path}`;
  const items = posts
    .map(
      (post) =>
        `<item><title>${escape(post.title)}</title><link>${url(postPath(post.slug))}</link><guid>${url(postPath(post.slug))}</guid><pubDate>${new Date(`${post.date}T00:00:00Z`).toUTCString()}</pubDate><description>${escape(post.description)}</description></item>`,
    )
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${escape(brand.name)} blog</title><link>${url(BLOG)}</link><description>${escape(brand.description)}</description>
${items}
</channel></rss>
`;
  return new Response(xml, {
    headers: { 'content-type': 'application/rss+xml; charset=utf-8' },
  });
}
