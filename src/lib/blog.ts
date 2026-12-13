// The blog's index of posts, read from content/blog at build time (see
// vite-blog-plugin.ts). A post's file name is its address.
import type { PostMeta } from '../../vite-blog-plugin';
import { BLOG } from './nav/addresses';

export type Post = PostMeta & { slug: string };

const metas = import.meta.glob<PostMeta>('../../content/blog/*.md', {
  import: 'meta',
  eager: true,
});
const bodies = import.meta.glob<string>('../../content/blog/*.md', { import: 'html' });

const slugOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.md'.length);

/** Newest first. */
export const posts: Post[] = Object.entries(metas)
  .map(([path, meta]) => ({ ...meta, slug: slugOf(path) }))
  .sort((a, b) => b.date.localeCompare(a.date));

/** The post's HTML; loaded only by the page that shows it. */
export const postHtml = (slug: string) => bodies[`../../content/blog/${slug}.md`]!();

export { BLOG };
export const postPath = (slug: string) => `${BLOG}/${slug}`;
export const RSS_PATH = `${BLOG}/rss.xml`;

export const formatDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en', { dateStyle: 'long', timeZone: 'UTC' });
