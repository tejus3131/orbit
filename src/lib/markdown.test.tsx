// The backlink forms (#263): board and card references may carry the
// chat message / comment / description event that cited this card, and
// the chip must survive rendering with its anchor intact — the token
// rename (5bdc2c0) ate the `?` separating the id from its anchor, so
// every backlink failed the UUID gate and degraded to plain text. The
// anchor attributes asserted here are the contract the landing code
// reads: BoardChat/CardDrawer turn data-message-id into a `?chat=`
// deep link, and the drawer lands on data-comment-id / data-event.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { renderMarkdown } from './markdown';

// The client build rewrites `new URL(…, import.meta.url)`, so paths are
// resolved from the module directory instead (probe-verified).
const moduleDir = dirname(fileURLToPath(import.meta.url));

const BOARD_ID = '11111111-1111-4111-8111-111111111111';
const MESSAGE_ID = '22222222-2222-4222-8222-222222222222';
const CARD_ID = '33333333-3333-4333-8333-333333333333';
const COMMENT_ID = '44444444-4444-4444-8444-444444444444';
const TEAM_ID = '55555555-5555-4555-8555-555555555555';

/** Parse the rendered fragment so assertions see elements, not string
 *  order (attribute order in the serialized HTML is an implementation
 *  detail). */
const chip = (html: string, selector: string) => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const el = doc.body.querySelector(selector);
  expect(el, `expected a chip matching ${selector} in: ${html}`).not.toBeNull();
  return el!;
};

describe('backlink forms render as chips with their anchors', () => {
  it('board:<id>?m=<message-id> — the board chip carries the citing message', () => {
    const html = renderMarkdown(`mentioned in [Design](board:${BOARD_ID}?m=${MESSAGE_ID})`, {
      boards: [{ id: BOARD_ID, name: 'Design' }],
    });
    const el = chip(html, '.orb-board-ref');
    expect(el.getAttribute('data-board-id')).toBe(BOARD_ID);
    expect(el.getAttribute('data-message-id')).toBe(MESSAGE_ID);
    // The chip shows the board's CURRENT name, not the written label.
    expect(el.textContent).toBe('Design');
  });

  it('card:<id>?c=<comment-id> — the card chip carries the citing comment', () => {
    const html = renderMarkdown(`see [the card](card:${CARD_ID}?c=${COMMENT_ID})`, {
      accessibleCardIds: new Set([CARD_ID]),
      crossCards: new Map([[CARD_ID, { title: 'Fix the chips', board: 'Orbit' }]]),
    });
    const el = chip(html, '.orb-card-ref');
    expect(el.getAttribute('data-card-id')).toBe(CARD_ID);
    expect(el.getAttribute('data-comment-id')).toBe(COMMENT_ID);
    expect(el.textContent).toBe('Orbit › Fix the chips');
  });

  it('card:<id>?e=description — the card chip carries the description event', () => {
    const html = renderMarkdown(`see [the card](card:${CARD_ID}?e=description)`, {
      accessibleCardIds: new Set([CARD_ID]),
    });
    const el = chip(html, '.orb-card-ref');
    expect(el.getAttribute('data-card-id')).toBe(CARD_ID);
    expect(el.getAttribute('data-event')).toBe('description');
  });

  it('an id that is not a UUID stays plain text (the gate survived the fix)', () => {
    const html = renderMarkdown('[not a board](board:junk?m=x)');
    expect(html).toContain('not a board');
    expect(html).not.toContain('orb-board-ref');
    expect(html).not.toContain('data-board-id');
  });

  it('a team mention chip wears the mention style plus the team marker', () => {
    const html = renderMarkdown('hey [platform](team:' + TEAM_ID + ')', {
      teams: [{ id: TEAM_ID, name: 'platform' }],
    });
    // The team chip rides .orb-mention (team tags read as tags); the
    // marker distinguishes it from a member chip in the DOM.
    const el = chip(html, '.orb-mention.orb-team-ref');
    expect(el.textContent).toBe('@platform');
  });
});

// The landing half of the contract lives in the click handlers: a board
// chip must deep-link with `?chat=` so create-board-ui's chat anchor can
// parse it (5bdc2c0 ate the `?` here too — the link silently broke).
// BoardChat's handler moved to chat/chips.ts (#137's split); the pin
// moved with it.
describe('board chips deep-link with ?chat=', () => {
  const navigateSources = [
    { name: 'BoardChat', path: 'chat/chips.ts' },
    { name: 'CardDrawer', path: 'CardDrawer.tsx' },
  ] as const;

  it.each(navigateSources)('$name builds the chat anchor URL', ({ path }) => {
    const text = readFileSync(resolve(moduleDir, `../components/board/${path}`), 'utf8');
    expect(text, `${path} must deep-link board chips with ?chat=`).toContain('?chat=${anchor}');
  });
});

describe('wide tables', () => {
  it('sit in a box that scrolls and takes keyboard focus', () => {
    const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(chip(html, '.orb-table').getAttribute('tabindex')).toBe('0');
    expect(chip(html, '.orb-table > table').textContent).toContain('1');
  });
});
