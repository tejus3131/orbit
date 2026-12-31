// An answered message, as its answer shows it: who wrote it and how it starts
// (ADR-0051). The text is only a preview: when the original is on screen, its
// own row is what counts.
import { decodeLabel, LABEL } from './reference-label';

export type Quote = {
  id: string;
  author: string;
  author_id: string | null;
  agent?: boolean;
  /** Markdown, cut. Empty when the original was deleted. */
  body: string;
  deleted?: boolean;
};

type Original = {
  id: string;
  body: string;
  author: string;
  author_id: string | null;
  agent?: boolean;
  deleted_at?: string | null;
};

const BODY_MAX = 400;

export const quoteOf = (row: Original): Quote => ({
  id: row.id,
  author: row.author,
  author_id: row.author_id,
  agent: Boolean(row.agent),
  body: row.deleted_at ? '' : row.body.slice(0, BODY_MAX),
  deleted: Boolean(row.deleted_at),
});

export const sameQuote = (a: Quote | null | undefined, b: Quote | null | undefined): boolean =>
  a === b ||
  (!a && !b) ||
  (!!a &&
    !!b &&
    a.id === b.id &&
    a.author === b.author &&
    a.author_id === b.author_id &&
    Boolean(a.agent) === Boolean(b.agent) &&
    a.body === b.body &&
    Boolean(a.deleted) === Boolean(b.deleted));

const REFERENCE = new RegExp(String.raw`!?\[(${LABEL}*)\]\(([^)\n]*)\)`, 'g');

/** Markdown as one plain line. `nameOf` gives a mentioned team or person the
 *  name they have now. */
export function excerptOf(body: string, nameOf?: (teamId: string) => string | undefined): string {
  return (
    body
      .replace(REFERENCE, (_all, label: string, href: string) => {
        if (href.startsWith('all:')) return '@All';
        const text = decodeLabel(label);
        if (!href.startsWith('team:')) return text;
        return `@${nameOf?.(href.slice(5)) ?? text.replace(/^@/, '')}`;
      })
      // The cut can go through a link.
      .replace(/!?\[[^\]\n]*(\]\([^)\n]*)?$/, '')
      .replace(/^\s*(```\S*|[-*_]{3,}|\|?[\s:|-]+\|)\s*$/gm, '')
      .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160)
  );
}
