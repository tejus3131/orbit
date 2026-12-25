// The page's one version check: one clock, one request, fewer from a hidden tab.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  HIDDEN_TOPIC_BEAT_MS,
  TOPIC_BEAT_MS,
  onTopicBeat,
  readTopicVersions,
} from './topic-versions';

const look = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('onTopicBeat', () => {
  let stops: (() => void)[] = [];
  const hold = (poll: () => void) => {
    const stop = onTopicBeat(poll);
    stops.push(stop);
    return stop;
  };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    for (const stop of stops) stop();
    stops = [];
    look('visible');
    vi.useRealTimers();
  });

  it('asks everyone in the same moment, until they stop', () => {
    const at: number[] = [];
    const stop = hold(() => at.push(Date.now()));
    vi.advanceTimersByTime(7_000);
    hold(() => at.push(Date.now()));
    vi.advanceTimersByTime(TOPIC_BEAT_MS - 7_000);
    expect(at).toHaveLength(2);
    expect(at[0]).toBe(at[1]);
    stop();
    vi.advanceTimersByTime(TOPIC_BEAT_MS);
    expect(at).toHaveLength(3);
  });

  it('does nothing in a render on the server', () => {
    vi.stubGlobal('document', undefined);
    try {
      const poll = vi.fn();
      hold(poll)();
      vi.advanceTimersByTime(TOPIC_BEAT_MS * 3);
      expect(poll).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a hidden tab asks once a minute: a removal must still reach it', () => {
    const poll = vi.fn();
    hold(poll);
    look('hidden');
    vi.advanceTimersByTime(HIDDEN_TOPIC_BEAT_MS - 1);
    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(HIDDEN_TOPIC_BEAT_MS * 3);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it('asks at once on a return after a longer absence', () => {
    const poll = vi.fn();
    hold(poll);
    look('hidden');
    vi.advanceTimersByTime(TOPIC_BEAT_MS + 10_000);
    expect(poll).not.toHaveBeenCalled();
    look('visible');
    vi.advanceTimersByTime(0);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('switching tabs neither delays a check nor adds one', () => {
    const poll = vi.fn();
    hold(poll);
    for (let i = 0; i < 19; i++) {
      look(i % 2 ? 'visible' : 'hidden');
      vi.advanceTimersByTime(1_000);
    }
    look('visible');
    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });
});

describe('readTopicVersions', () => {
  const clientWith = (result: { data: unknown; error?: unknown }) => {
    const filters: [string, string[]][] = [];
    const from = vi.fn(() => {
      const query = {
        in: (column: string, values: string[]) => {
          filters.push([column, values]);
          return query;
        },
        then: (done: (value: unknown) => unknown) => Promise.resolve(result).then(done),
      };
      return { select: () => query };
    });
    return { client: { from }, from, filters };
  };

  it('answers questions of one moment with one request, about held topics only', async () => {
    const { client, from, filters } = clientWith({
      data: [
        { scope: 'board', scope_id: 'b1', version: 3 },
        { scope: 'relay', scope_id: 'w1', version: '7' },
      ],
    });
    const [boards, relay] = await Promise.all([
      readTopicVersions(client, ['board:b1', 'workspace:w1']),
      readTopicVersions(client, ['relay:w1']),
    ]);
    expect(from).toHaveBeenCalledTimes(1);
    expect(filters).toEqual([
      ['scope', ['board', 'workspace', 'relay']],
      ['scope_id', ['b1', 'w1']],
    ]);
    expect(boards.get('board:b1')).toBe(3);
    expect(boards.has('workspace:w1')).toBe(false);
    expect(relay.get('relay:w1')).toBe(7);
    await readTopicVersions(client, ['relay:w1']);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it('a failed read rejects: it is not the answer "no version"', async () => {
    const { client } = clientWith({ data: null, error: new Error('down') });
    await expect(readTopicVersions(client, ['board:b1'])).rejects.toThrow('down');
  });
});
