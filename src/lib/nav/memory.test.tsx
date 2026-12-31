import { beforeEach, describe, expect, it, vi } from 'vitest';

import { canGoBack, currentEntry, installHistory } from './history';
import { carryPanel, closePanel, panelOf, withPanel, withoutPanel } from './panel';
import { parentOf } from './up';
import { remember } from './places';

describe('the panel in the address', () => {
  it('belongs to the board in the middle unless `on` names another', () => {
    expect(panelOf('/b/one', '?card=a')).toMatchObject({ boardId: 'one', card: 'a' });
    expect(panelOf('/b/two', '?card=a&on=one')).toMatchObject({ boardId: 'one' });
    expect(panelOf('/b/one', '')).toBeNull();
    expect(panelOf('/home', '?card=a')).toBeNull();
  });

  it('replaces what it held, keeping the rest of the address', () => {
    expect(withPanel('/b/one', '?perf=1&chat=1&comment=c', 'one', { card: 'a' })).toBe(
      '/b/one?perf=1&card=a',
    );
    expect(withPanel('/b/two', '', 'one', { settings: true })).toBe('/b/two?settings=1&on=one');
    expect(withPanel('/b/one', '?mine=1', 'one', { needs: true })).toBe('/b/one?mine=1&needs=you');
    expect(withPanel('/b/one', '?needs=you', 'one', { card: 'a' })).toBe('/b/one?card=a');
    expect(withoutPanel('/b/one', '?card=a&on=two&perf=1')).toBe('/b/one?perf=1');
  });

  it('stays beside the next board', () => {
    expect(carryPanel('/b/two', '/b/one', '?card=a')).toBe('/b/two?card=a&on=one');
    expect(carryPanel('/b/one', '/b/two', '?card=a&on=one')).toBe('/b/one?card=a');
    expect(carryPanel('/b/two', '/b/one', '')).toBe('/b/two');
  });
});

describe('history', () => {
  beforeEach(() => {
    installHistory();
  });

  it('counts depth over pushes and keeps it over replaces', () => {
    window.history.replaceState(null, '', '/b/one');
    const start = currentEntry()!.orbDepth;
    window.history.pushState(null, '', '/b/one?card=a');
    expect(currentEntry()).toMatchObject({ orbDepth: start + 1, orbPrev: '/b/one' });
    const id = currentEntry()!.orbEntry;
    window.history.replaceState({ _depth: 3 }, '', '/b/one?card=a&x=1');
    expect(currentEntry()).toMatchObject({ orbEntry: id, orbDepth: start + 1 });
    expect(canGoBack()).toBe(true);
  });

  it('closes a panel by going back only when the step behind is this view', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const navigate = vi.fn();
    window.history.replaceState(null, '', '/b/one');
    window.history.pushState(null, '', '/b/one?card=a');
    closePanel('/b/one', '?card=a', navigate);
    expect(back).toHaveBeenCalledOnce();
    window.history.pushState(null, '', '/b/one?card=b');
    closePanel('/b/one', '?card=b', navigate);
    expect(navigate).toHaveBeenCalledWith('/b/one');
    back.mockRestore();
  });
});

describe('the back arrow with nothing behind', () => {
  it('goes one level up and never off Orbit', () => {
    expect(parentOf('/b/one', '?card=a', 'ws')).toBe('/b/one');
    expect(parentOf('/b/one', '', 'ws')).toBe('/w/ws');
    expect(parentOf('/b/one', '', null)).toBe('/home');
    expect(parentOf('/w/ws/tags/t', '', null)).toBe('/w/ws/tags');
    expect(parentOf('/w/ws/t/x', '', null)).toBe('/w/ws/people?tab=teams');
    expect(parentOf('/w/ws', '', 'ws')).toBe('/home');
    expect(parentOf('/home/agents/x', '', null)).toBe('/home/agents');
    expect(parentOf('/home', '', null)).toBeNull();
  });
});

describe('recent places', () => {
  it('keeps the newest first, once each', () => {
    const place = (href: string) => ({ href, title: href, context: '', boardId: 'b', at: 1 });
    const list = remember(remember([place('/b/1')], place('/b/2')), place('/b/1'));
    expect(list.map((entry) => entry.href)).toEqual(['/b/1', '/b/2']);
  });
});
