// Blog posts are Markdown files in content/blog, turned into HTML at build
// time: a post module exports `meta` and `html`, and no Markdown parser ships
// to the browser. The text is the repo's own, so it is not sanitized.
import { Marked } from 'marked';
import type { Plugin } from 'vite';

export type PostMeta = { title: string; description: string; date: string; author: string };

const KEYS = ['title', 'description', 'date', 'author'] as const;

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
  return { meta: fields as PostMeta, body: match[2]! };
}

export function blogPlugin(): Plugin {
  const marked = new Marked({ gfm: true });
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
