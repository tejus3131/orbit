import { describe, expect, it } from 'vitest';

import { renderMarkdown } from './markdown';
import { linksToMessage } from './shared-messages';
import { sharePath } from './nav/share';

const ID = '44444444-1111-4111-8111-444444444444';
const PLACE = '22222222-1111-4111-8111-222222222222';
const at = (path: string) => `${window.location.origin}${path}`;

describe('linksToMessage', () => {
  it.each([
    `see [Message from Mia](message:${ID})`,
    `[Comment](comment:${ID})`,
    at(`/m/${ID}`),
    `look ${at(sharePath(`/c/${PLACE}?chat=${ID}`)!)}, please`,
    `<${at(`/w/${ID}/c/${PLACE}?chat=${ID}`)}>`,
  ])('finds one in %s', (text) => expect(linksToMessage(text)).toBe(true));
  it.each(['hello', `[x](card:${ID})`, at(`/c/${PLACE}`), `https://elsewhere.test/m/${ID}`])(
    'finds none in %s',
    (text) => expect(linksToMessage(text)).toBe(false),
  );
});

describe('an address of this Orbit in a text', () => {
  const show = (
    path: string,
    found: { kind: string; id: string; label: string } | null | undefined,
  ) => {
    const box = document.createElement('div');
    box.innerHTML = renderMarkdown(`here ${at(path)}`, { nameOf: () => found });
    return box;
  };
  it('reads as what it is, and still leads there', () => {
    const box = show(`/c/${PLACE}`, { kind: 'conversation', id: PLACE, label: '#launch' });
    expect(box.textContent?.trim()).toBe('here #launch');
    expect(box.querySelector('a')?.getAttribute('href')).toBe(at(`/c/${PLACE}`));
  });
  it('says no more than the kind to someone who cannot see it', () => {
    const box = show(`/c/${PLACE}`, null);
    expect(box.textContent?.trim()).toBe('here private conversation');
    expect(box.querySelector('a')).toBeNull();
  });
  it('stays an address until the answer comes', () => {
    expect(show(`/w/${PLACE}`, undefined).textContent).toContain(at(`/w/${PLACE}`));
  });
});
