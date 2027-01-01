import { describe, expect, it } from 'vitest';

import { brand } from '../brand';
import { messageHref } from './message-place';
import { orbitTarget } from './orbit-url';
import { sharePath } from './share';

const id = (digit: string) => `${digit.repeat(8)}-1111-4111-8111-${digit.repeat(12)}`;
const [WS, BOARD, CARD, SAID, OTHER] = ['1', '2', '3', '4', '5'].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
const at = (path: string) => orbitTarget(`${window.location.origin}${path}`);

describe('orbitTarget', () => {
  it.each([
    [`/b/${BOARD}`, { kind: 'board', id: BOARD }],
    [`/w/${WS}/b/${BOARD}?chat=1`, { kind: 'board', id: BOARD }],
    [`/w/${WS}/b/${BOARD}?chat=${SAID}`, { kind: 'message', id: SAID, boardId: BOARD }],
    [`/b/${BOARD}?card=${CARD}&tab=activity`, { kind: 'card', id: CARD }],
    [
      `/b/${BOARD}?card=${CARD}&comment=${SAID}`,
      { kind: 'comment', id: SAID, boardId: BOARD, cardId: CARD },
    ],
    [`/home?card=${CARD}&on=${BOARD}`, { kind: 'card', id: CARD }],
    [`/m/${SAID}`, { kind: 'message', id: SAID }],
    [`/w/${WS}/tags/${OTHER}`, { kind: 'tag', id: OTHER }],
    [`/w/${WS}/t/${OTHER}`, { kind: 'team', id: OTHER }],
    [`/t/${OTHER}`, { kind: 'team', id: OTHER }],
    [`/p/${OTHER}`, { kind: 'team', id: OTHER }],
    [`/u/${OTHER}`, { kind: 'user', id: OTHER }],
    [`/w/${WS}`, { kind: 'workspace', id: WS }],
    [`/c/${OTHER}`, { kind: 'conversation', id: OTHER }],
    [`/w/${WS}/c/${OTHER}`, { kind: 'conversation', id: OTHER }],
    [`/w/${WS}/c/${OTHER}?chat=${SAID}`, { kind: 'message', id: SAID }],
  ])('reads %s', (path, target) => {
    expect(at(path)).toEqual(target);
  });

  it('opens a copied link of a message and of a comment', () => {
    const copied = (cardId: string | null) =>
      at(sharePath(messageHref(SAID, { boardId: BOARD, cardId }))!);
    expect(copied(null)).toEqual({ kind: 'message', id: SAID, boardId: BOARD });
    expect(copied(CARD)).toMatchObject({ kind: 'comment', id: SAID });
  });

  it('knows the public address of this Orbit, and no other site', () => {
    expect(orbitTarget(`${brand.url}/b/${BOARD}`)).toEqual({ kind: 'board', id: BOARD });
    expect(orbitTarget(`https://example.com/b/${BOARD}`)).toBeNull();
    expect(orbitTarget(`${brand.url}.evil.test/b/${BOARD}`)).toBeNull();
  });

  it.each(['/home', `/w/${WS}/people`, '/b/not-an-id', '/s/nonsense', '/search?q=x'])(
    'has nothing to name in %s',
    (path) => {
      expect(at(path)).toBeNull();
    },
  );

  it('is not confused by text that is no address', () => {
    expect(orbitTarget('hello')).toBeNull();
    expect(orbitTarget('')).toBeNull();
  });
});
