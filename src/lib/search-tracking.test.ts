import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { trackSearch } from './search-tracking';
import { setTelemetryRuntimeForTests, type TelemetryRuntime } from './telemetry';

const capture = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  capture.mockClear();
  setTelemetryRuntimeForTests({ capture } as unknown as TelemetryRuntime);
});
afterEach(() => {
  vi.useRealTimers();
  setTelemetryRuntimeForTests(null);
});

it('says which filters a search used, never what was typed or picked', () => {
  trackSearch('salary tag:secret is:finished', 3, false, Date.now());
  expect(capture).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(capture).toHaveBeenCalledWith('search_done', {
    filters: 'tag,is',
    has_words: true,
    results: 3,
    offline: false,
    ms: 0,
  });
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/salary|secret|finished/);
});

it('does not count an empty search', () => {
  expect(trackSearch('  ', 0, false, Date.now())).toBeUndefined();
});
