// Blog posts are Markdown files in content/blog, turned into HTML at build
// time: a post module exports `meta` and `html`, and no Markdown parser ships
// to the browser. The text is the repo's own, so it is not sanitized.
import { Marked } from 'marked';
import type { Plugin } from 'vite';

import { lightOf } from './src/lib/blog-pictures';

export type PostMeta = {
  title: string;
  description: string;
  date: string;
  author: string;
  /** The one word above the title: Guide, Release, Notes. */
  topic: string;
  /** What the cover shows, for people who cannot see it. */
  cover: string;
  /** Reading time. */
  minutes: number;
};

const KEYS = ['title', 'description', 'date', 'author', 'topic', 'cover'] as const;
const WORDS_A_MINUTE = 200;

/** `key: value` lines between `---` fences; a missing key fails the build. */
export function parsePost(source: string, file: string): { meta: PostMeta; body: string } {
  const match = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${file}: no frontmatter block`);
  const fields = Object.fromEntries(
    match[1]!.split('\n').map((line) => {
      const at = line.indexOf(':');
      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
    }),
  );
  for (const key of KEYS) {
    if (!fields[key]) throw new Error(`${file}: frontmatter is missing "${key}"`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date!)) throw new Error(`${file}: date is YYYY-MM-DD`);
  const body = match[2]!;
  const minutes = Math.max(1, Math.round(body.split(/\s+/).length / WORDS_A_MINUTE));
  return { meta: { ...(fields as Omit<PostMeta, 'minutes'>), minutes }, body };
}

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

export function blogPlugin(): Plugin {
  const marked = new Marked({
    gfm: true,
    renderer: {
      // The look of components/public/CodeBlock; the post page does the copying.
      code: ({ text, lang }) =>
        `<div class="prose-code"><div><span>${lang === 'bash' ? 'Terminal' : (lang ?? '')}</span><button type="button" data-copy>Copy</button></div><pre tabindex="0"><code>${escapeHtml(text)}</code></pre></div>`,
      // Every picture is made at this size (scripts/generate-blog-art.mjs).
      image: ({ href, text, title }) =>
        `<figure>${[
          ['dark', href],
          ['light', lightOf(href)],
        ]
          .map(
            ([theme, src]) =>
              `<img data-on="${theme}" src="${src}" alt="${escapeHtml(text)}" width="1600" height="840" loading="lazy" decoding="async">`,
          )
          .join('')}${title ? `<figcaption>${escapeHtml(title)}</figcaption>` : ''}</figure>`,
    },
  });
  return {
    name: 'orbit-blog',
    transform(source, id) {
      const file = id.split('?')[0]!;
      if (!/\/content\/blog\/[^/]+\.md$/.test(file)) return;
      const { meta, body } = parsePost(source, file);
      return {
        code: `export const meta = ${JSON.stringify(meta)};\nexport const html = ${JSON.stringify(marked.parse(body))};`,
        map: null,
      };
    },
  };
}
