// The top bar's mark: what it shows, and when it says nothing.
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  DONE_MS,
  FAILED_MS,
  SHOW_AFTER_MS,
  changesSomething,
  createActivity,
  outcomeOf,
  followActivity,
} from './in-progress';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const after = (ms: number) => {
  vi.advanceTimersByTime(ms);
  flush();
};

it('a quick answer shows nothing', () => {
  const activity = createActivity();
  const end = activity.begin(true);
  after(SHOW_AFTER_MS - 1);
  end('saved');
  after(5_000);
  expect(activity.mark()).toBeNull();
});

it('a slow save turns, ticks, and goes', () => {
  const activity = createActivity();
  const end = activity.begin(true);
  after(SHOW_AFTER_MS);
  expect(activity.mark()).toBe('loading');
  end('saved');
  flush();
  expect(activity.mark()).toBe('success');
  after(DONE_MS);
  expect(activity.mark()).toBeNull();
});

it('a slow read just goes away', () => {
  const activity = createActivity();
  const end = activity.begin(true);
  after(SHOW_AFTER_MS);
  end('quiet');
  flush();
  expect(activity.mark()).toBeNull();
});

it('turns until the last of several is back, and one failure outweighs a save', () => {
  const activity = createActivity();
  const first = activity.begin(true);
  const second = activity.begin(true);
  after(SHOW_AFTER_MS);
  first('failed');
  flush();
  expect(activity.mark()).toBe('loading');
  second('saved');
  flush();
  expect(activity.mark()).toBe('issue');
  after(FAILED_MS);
  expect(activity.mark()).toBeNull();
});

it('the reading that follows a save leaves the tick alone', () => {
  const activity = createActivity();
  const end = activity.begin(true);
  after(SHOW_AFTER_MS);
  end('saved');
  const read = activity.begin(true, false);
  after(10);
  expect(activity.mark()).toBe('success');
  read('quiet');
  after(DONE_MS);
  expect(activity.mark()).toBeNull();
});

it('what the app does by itself is not shown', () => {
  const activity = createActivity();
  const end = activity.begin();
  after(SHOW_AFTER_MS);
  expect(activity.mark()).toBeNull();
  end('failed');
  flush();
  expect(activity.mark()).toBeNull();
});

it('a press is a request, typing in a field is not', () => {
  const activity = createActivity();
  const stop = followActivity(activity);
  const field = document.createElement('input');
  document.body.append(field);
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
  activity.begin();
  after(SHOW_AFTER_MS);
  expect(activity.mark()).toBeNull();
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  activity.begin();
  after(SHOW_AFTER_MS);
  expect(activity.mark()).toBe('loading');
  stop();
  field.remove();
});

it('tells a change from a read by the function’s name', () => {
  expect(changesSomething('/_server/data/renameWorkspace-1a2b3c')).toBe(true);
  expect(changesSomething('/_server/data/getBoards-1a2b3c?args=1')).toBe(false);
  expect(changesSomething('/_server/src/lib/boards.ts%23getBoards')).toBe(false);
  expect(changesSomething('/_server/src/lib/boards.ts%23markInboxSeen')).toBe(false);
});

it('a refused change gets no tick, and a page that may not be read is quiet', () => {
  const answer = (status: number, headers?: HeadersInit) =>
    new Response(null, headers ? { status, headers } : { status });
  expect(outcomeOf(answer(200), true)).toBe('saved');
  expect(outcomeOf(answer(403), true)).toBe('failed');
  expect(outcomeOf(answer(200, { 'X-Server-Function-Error': 'no' }), true)).toBe('failed');
  expect(outcomeOf(answer(500), false)).toBe('failed');
  expect(outcomeOf(answer(403), false)).toBe('quiet');
});
