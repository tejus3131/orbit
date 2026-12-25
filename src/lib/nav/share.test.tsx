import { describe, expect, it } from 'vitest';

import { forwardAddress } from './addresses';
import { shortPath } from '../../../supabase/functions/mcp/short-link';
import { decodeShare, encodeShare, sharePath } from './share';

// Bytes above 0x7f and below 0x10 are where a careless hex conversion breaks.
const WS = '5eed0000-0000-4000-8001-00000000000a';
const BOARD = '5eed0000-0000-4000-8003-000000000001';
const CARD = 'ffee09f0-0a0b-4c0d-8e0f-0123456789ab';

describe('shared links', () => {
  it('turns a card address into a short code and back', () => {
    const code = encodeShare(`/b/${BOARD}?card=${CARD}`)!;
    expect(code.length).toBeLessThan(60);
    expect(decodeShare(code)).toBe(`/b/${BOARD}?card=${CARD}`);
  });

  it('is written the same way by the MCP server', () => {
    const at = (card_id: string | null, message_id: string | null) =>
      shortPath({ board_id: BOARD, card_id, message_id });
    expect(at(null, null)).toBe(sharePath(`/b/${BOARD}`));
    expect(at(CARD, null)).toBe(sharePath(`/b/${BOARD}?card=${CARD}`));
    expect(at(CARD, WS)).toBe(sharePath(`/b/${BOARD}?card=${CARD}&comment=${WS}`));
    expect(at(null, WS)).toBe(sharePath(`/b/${BOARD}?chat=${WS}`));
  });

  it('drops the workspace: the entry address finds it again', () => {
    expect(decodeShare(encodeShare(`/w/${WS}/b/${BOARD}?chat=1`)!)).toBe(`/b/${BOARD}?chat=1`);
  });

  it('keeps workspace pages and account pages whole', () => {
    for (const href of [`/w/${WS}/people`, `/w/${WS}`, '/home/notifications', '/search?q=a+b']) {
      expect(decodeShare(encodeShare(href)!)).toBe(href);
    }
  });

  it('never carries a visit-only parameter', () => {
    expect(decodeShare(encodeShare(`/home?sent=1&next=%2Fx`)!)).toBe('/home');
  });

  it('shares only signed-in pages, and never a share or the launcher', () => {
    for (const href of ['/', '/auth', '/terms', 'https://evil.example/home', '/open', '/s/abc']) {
      expect(encodeShare(href)).toBeNull();
    }
  });

  it('turns every other code into nothing', () => {
    for (const code of ['', 'not a code', 'AA', 'AQ', '////', 'Ag']) {
      expect(decodeShare(code)).toBeNull();
    }
  });

  it('cannot be made to point off the app', () => {
    // version 1, literal "/evil" segment, separator
    const bytes = [1, 0x41, 5, ...new TextEncoder().encode('/evil'), 0x7f];
    const code = btoa(String.fromCharCode(...bytes)).replace(/=+$/, '');
    expect(decodeShare(code)).toBeNull();
  });

  it('opens through the forwarding table', () => {
    const path = sharePath(`/w/${WS}/b/${BOARD}?card=${CARD}`)!;
    expect(forwardAddress(path, '')).toBe(`/b/${BOARD}?card=${CARD}`);
    expect(forwardAddress('/s/garbage')).toBeNull();
  });
});
