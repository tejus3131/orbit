import { afterEach, describe, expect, it } from 'vitest';

import { allCommands, matching, provideCommands, type Command } from './registry';
import { createKeyMatcher, setSingleKeysOff } from './shortcuts';

const command = (id: string, keys?: string, title = id): Command => ({
  id,
  group: 'Do',
  title,
  keys,
  run: () => {},
});
const list = [command('home', 'g h'), command('close', ']'), command('palette', 'mod+k')];

const press = (key: string, init: KeyboardEventInit = {}, target: Element = document.body) => {
  const event = new KeyboardEvent('keydown', { key, ...init });
  Object.defineProperty(event, 'target', { value: target });
  return event;
};

describe('the command registry', () => {
  it('lists what is provided until it is removed, matching every word', () => {
    const remove = provideCommands(() => [command('a', undefined, 'New board')]);
    expect(matching(allCommands(), 'board new').map((c) => c.id)).toEqual(['a']);
    expect(matching(allCommands(), 'board tag')).toEqual([]);
    remove();
    expect(allCommands()).toEqual([]);
  });
});

describe('shortcuts', () => {
  afterEach(() => setSingleKeysOff(false));

  it('runs a sequence and a modifier key', () => {
    const match = createKeyMatcher(() => list);
    expect(match(press('g'))).toBeNull();
    expect(match(press('h'))?.id).toBe('home');
    expect(match(press('k', { metaKey: true }))?.id).toBe('palette');
  });

  it('forgets a half sequence after a pause', () => {
    let now = 0;
    const match = createKeyMatcher(
      () => list,
      () => now,
    );
    match(press('g'));
    now = 5000;
    expect(match(press('h'))).toBeNull();
  });

  it('never fires single keys while typing, but keeps ⌘K', () => {
    const match = createKeyMatcher(() => list);
    const input = document.createElement('input');
    expect(match(press(']', {}, input))).toBeNull();
    expect(match(press('k', { ctrlKey: true }, input))?.id).toBe('palette');
  });

  it('turns single keys off', () => {
    setSingleKeysOff(true);
    const match = createKeyMatcher(() => list);
    expect(match(press(']'))).toBeNull();
    expect(match(press('k', { metaKey: true }))?.id).toBe('palette');
  });
});
