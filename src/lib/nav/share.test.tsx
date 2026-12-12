import { describe, expect, it } from 'vitest';

import { forwardAddress } from './addresses';
import { decodeShare, encodeShare, sharePath } from './share';

const WS = '11111111-1111-4111-8111-111111111111';
const BOARD = '22222222-2222-4222-8222-222222222222';
const CARD = '33333333-3333-4333-8333-333333333333';

describe('shared links', () => {
  it('turns a card address into a short code and back', () => {
    const code = encodeShare(`/b/${BOARD}?card=${CARD}`)!;
    expect(code.length).toBeLessThan(60);
    expect(decodeShare(code)).toBe(`/b/${BOARD}?card=${CARD}`);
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
