// What an address of this Orbit points to, read from the address alone. Pure:
// the text renderer and the text box share it.
import { brand } from '../brand';
import { boardIn } from './panel';
import { decodeShare } from './share';

export type OrbitTarget =
  | { kind: 'board' | 'card' | 'team' | 'tag' | 'user' | 'conversation' | 'workspace'; id: string }
  /** `boardId` when the address says it. */
  | { kind: 'message'; id: string; boardId?: string }
  | { kind: 'comment'; id: string; boardId?: string; cardId?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: string | null | undefined): string | undefined =>
  value && UUID.test(value) ? value.toLowerCase() : undefined;

const ownOrigins = (): string[] => [
  new URL(brand.url).origin,
  ...(typeof window === 'undefined' ? [] : [window.location.origin]),
];

/** The most exact thing the address names: a comment before its card, a card
 *  before its board. Null for another site and for pages that are no thing. */
export function orbitTarget(address: string): OrbitTarget | null {
  let url: URL;
  try {
    url = new URL(address.trim());
    if (!ownOrigins().includes(url.origin)) return null;
    const code = url.pathname.match(/^\/s\/([^/]+)\/?$/)?.[1];
    if (code) {
      const path = decodeShare(code);
      if (!path) return null;
      url = new URL(path, url.origin);
    }
  } catch {
    return null;
  }
  const [first, second, kind, last] = url.pathname.split('/').filter(Boolean);
  if (first === 'm') {
    const id = idOf(second);
    return id ? { kind: 'message', id } : null;
  }
  const query = (name: string) => idOf(url.searchParams.get(name));
  const boardId = query('on') ?? idOf(boardIn(url.pathname));
  if (boardId) {
    const cardId = query('card');
    const comment = cardId && query('comment');
    if (comment) return { kind: 'comment', id: comment, boardId, cardId };
    if (cardId) return { kind: 'card', id: cardId };
    const message = query('chat');
    if (message) return { kind: 'message', id: message, boardId };
    return { kind: 'board', id: boardId };
  }
  if (first === 'w' && !kind) {
    const workspace = idOf(second);
    return workspace ? { kind: 'workspace', id: workspace } : null;
  }
  const [page, thing] = first === 'w' ? [kind, last] : [first, second];
  const id = idOf(thing);
  if (!id) return null;
  if (page === 'c') {
    const message = query('chat');
    return message ? { kind: 'message', id: message } : { kind: 'conversation', id };
  }
  if (page === 'tags') return { kind: 'tag', id };
  if (page === 't' || page === 'p') return { kind: 'team', id };
  if (page === 'u') return { kind: 'user', id };
  return null;
}
