// An answered message, as its answer shows it: who wrote it and how it starts
// (ADR-0051). The text is only a preview: when the original is on screen, its
// own row is what counts.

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
