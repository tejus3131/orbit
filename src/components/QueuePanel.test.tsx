// The queue panel (#258): its entries, its states and its actions. The
// queue API is a controllable double — the panel's whole contract with
// lib/offline-queue (listQueue, subscribeQueue, cancelQueued,
// dependentsOf, retryQueued); the panel state (lib/queue-panel) and
// the connectivity verdict (lib/offline-state) are real, because the
// banner opens this same panel through them (the banner's half is
// e2e's, offline-queue-panel.spec.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import type { QueuedAction } from '../lib/offline-queue';

// The queue double: `state` is what the panel reads, `emit` is the
// store change that pokes a refresh, and `api` is the mocked module.
const ctl = vi.hoisted(() => {
  const listeners = new Set<(queue: QueuedAction[]) => void>();
  const state = { queue: [] as QueuedAction[], dependents: {} as Record<string, string[]> };
  return {
    state,
    emit() {
      for (const listener of listeners) listener([...state.queue]);
    },
    api: {
      listQueue: () => state.queue,
      subscribeQueue: (listener: (queue: QueuedAction[]) => void) => {
        listeners.add(listener);
        listener(state.queue);
        return () => listeners.delete(listener);
      },
      cancelQueued: vi.fn(async () => ({ removed: [] as string[] })),
      dependentsOf: (id: string) => state.dependents[id] ?? [],
      retryQueued: vi.fn(async () => {}),
    },
  };
});

vi.mock('../lib/offline-queue', () => ctl.api);

import { QueuePanel } from './QueuePanel';
import { closeQueuePanel, openQueuePanel } from '../lib/queue-panel';

const action = (over: Partial<QueuedAction> & Pick<QueuedAction, 'id'>): QueuedAction => ({
  kind: 'create-card',
  summary: `Change ${over.id}`,
  enqueuedAt: 0,
  state: 'waiting',
  ...over,
});

const harness = () => render(() => <QueuePanel />);

/** The panel row holding one summary sentence. */
const rowOf = (utils: ReturnType<typeof render>, summary: string) =>
  within(utils.getByText(summary).closest('li') as HTMLLIElement);

/** A store change: push a fresh snapshot to every live subscriber. */
const setQueue = (...actions: QueuedAction[]) => {
  ctl.state.queue = actions;
  ctl.emit();
  flush();
};

/** Open the panel through its shared entry; returns the dialog. */
const openPanel = (utils: ReturnType<typeof render>) => {
  openQueuePanel();
  flush();
  return utils.getByRole('dialog', { name: 'Queued changes' }) as HTMLElement;
};

beforeEach(() => {
  ctl.state.queue = [];
  ctl.state.dependents = {};
  ctl.api.cancelQueued.mockClear();
  ctl.api.retryQueued.mockClear();
});

afterEach(() => {
  cleanup();
  closeQueuePanel();
});

describe('QueuePanel', () => {
  it('renders nothing for an empty queue — no entry, and nothing to open', () => {
    const h = harness();
    openQueuePanel();
    flush();
    expect(h.container.textContent).toBe('');
    expect(h.queryByRole('button')).toBeNull();
  });

  it('online, the chip names the refused work and opens the panel with every change and its state', () => {
    ctl.state.queue = [
      action({ id: 'w1', summary: 'Add card “Fix login” to “To do”' }),
      action({
        id: 'f1',
        state: 'failed',
        summary: 'Move #12 to “Done”',
        reason: 'the server refused it',
      }),
      action({
        id: 'c1',
        state: 'conflict',
        summary: 'Rename card to “Fix sign-in”',
        reason: 'it changed on the server first',
      }),
    ];
    const h = harness();
    // Waiting work is no entry — the drainer is sending it.
    expect(h.getByRole('button', { name: '⚠ 2 changes didn’t send' })).toBeTruthy();
    fireEvent.click(h.getByRole('button', { name: /didn’t send/ }));
    const panel = openPanel(h);
    expect(panel.textContent).toContain('Add card “Fix login” to “To do”');
    expect(panel.textContent).toContain('Move #12 to “Done”');
    expect(panel.textContent).toContain('Rename card to “Fix sign-in”');
    // Each state as a word, never just a colour.
    expect(panel.textContent).toContain('Waiting');
    expect(panel.textContent).toContain('Didn’t send');
    expect(panel.textContent).toContain('Conflict');
    // The refusal's reason shows with the decision.
    expect(panel.textContent).toContain('the server refused it');
    expect(panel.textContent).toContain('it changed on the server first');
  });

  it('online with only waiting work shows no entry', () => {
    ctl.state.queue = [action({ id: 'w1' })];
    const h = harness();
    expect(h.queryByRole('button', { name: /didn’t send/ })).toBeNull();
  });

  it('offline, the chip hides — the banner owns the entry then', () => {
    ctl.state.queue = [
      action({ id: 'f1', state: 'failed', summary: 'Move #12 to “Done”', reason: 'refused' }),
    ];
    const h = harness();
    expect(h.queryByRole('button', { name: /didn’t send/ })).not.toBeNull();
    window.dispatchEvent(new Event('offline'));
    flush();
    // The chip is gone (the live region keeps its last words, so the
    // assertion targets the button itself).
    expect(h.queryByRole('button', { name: /didn’t send/ })).toBeNull();
  });

  it('cancels a change outright when nothing depends on it', () => {
    ctl.state.queue = [action({ id: 'w1', summary: 'Add card “Fix login” to “To do”' })];
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    flush();
    expect(ctl.api.cancelQueued).toHaveBeenCalledWith('w1');
  });

  it('asks before cancelling a change other queued changes depend on', () => {
    ctl.state.queue = [
      action({ id: 'b1', summary: 'Add card “Fix login” to “To do”' }),
      action({ id: 'd1', summary: 'Comment on #12' }),
    ];
    ctl.state.dependents = { b1: ['d1'] };
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(
      rowOf(h, 'Add card “Fix login” to “To do”').getByRole('button', { name: 'Cancel' }),
    );
    flush();
    // The count is named BEFORE anything is removed.
    expect(ctl.api.cancelQueued).not.toHaveBeenCalled();
    expect(panel.textContent).toContain('This takes 1 other queued change with it');
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel all' }));
    flush();
    expect(ctl.api.cancelQueued).toHaveBeenCalledWith('b1');
  });

  it('“Keep” backs out of the confirmation without cancelling anything', () => {
    ctl.state.queue = [
      action({ id: 'b1', summary: 'Add card “Fix login” to “To do”' }),
      action({ id: 'd1', summary: 'Comment on #12' }),
    ];
    ctl.state.dependents = { b1: ['d1', 'd2'] };
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(
      rowOf(h, 'Add card “Fix login” to “To do”').getByRole('button', { name: 'Cancel' }),
    );
    flush();
    expect(panel.textContent).toContain('This takes 2 other queued changes with it');
    fireEvent.click(within(panel).getByRole('button', { name: 'Keep' }));
    flush();
    expect(ctl.api.cancelQueued).not.toHaveBeenCalled();
    expect(panel.textContent).not.toContain('This takes');
  });

  it('failed: “Try again” retries the refusal, “Discard” cancels it', () => {
    ctl.state.queue = [
      action({
        id: 'f1',
        state: 'failed',
        summary: 'Move #12 to “Done”',
        reason: 'the server refused it',
      }),
    ];
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(within(panel).getByRole('button', { name: 'Try again' }));
    flush();
    expect(ctl.api.retryQueued).toHaveBeenCalledWith('f1');
    expect(ctl.api.retryQueued).not.toHaveBeenCalledWith('f1', { applyAnyway: true });
    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    flush();
    expect(ctl.api.cancelQueued).toHaveBeenCalledWith('f1');
  });

  it('conflict: “Apply anyway” drops the expected state, “Discard” cancels', () => {
    ctl.state.queue = [
      action({
        id: 'c1',
        state: 'conflict',
        summary: 'Rename card to “Fix sign-in”',
        reason: 'it changed on the server first',
      }),
    ];
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply anyway' }));
    flush();
    expect(ctl.api.retryQueued).toHaveBeenCalledWith('c1', { applyAnyway: true });
    fireEvent.click(within(panel).getByRole('button', { name: 'Discard' }));
    flush();
    expect(ctl.api.cancelQueued).toHaveBeenCalledWith('c1');
  });

  it('a refused change with dependents confirms its “Discard” too', () => {
    ctl.state.queue = [
      action({
        id: 'c1',
        state: 'conflict',
        summary: 'Rename card to “Fix sign-in”',
        reason: 'it changed on the server first',
      }),
      action({ id: 'd1', summary: 'Comment on #12' }),
    ];
    ctl.state.dependents = { c1: ['d1'] };
    const h = harness();
    const panel = openPanel(h);
    fireEvent.click(
      rowOf(h, 'Rename card to “Fix sign-in”').getByRole('button', { name: 'Discard' }),
    );
    flush();
    expect(ctl.api.cancelQueued).not.toHaveBeenCalled();
    expect(panel.textContent).toContain('This takes 1 other queued change with it');
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel all' }));
    flush();
    expect(ctl.api.cancelQueued).toHaveBeenCalledWith('c1');
  });

  it('Escape closes the panel', () => {
    ctl.state.queue = [action({ id: 'w1', summary: 'Add card “Fix login” to “To do”' })];
    const h = harness();
    openPanel(h);
    fireEvent.keyDown(window, { key: 'Escape' });
    flush();
    expect(h.queryByRole('dialog')).toBeNull();
  });

  it('closes itself when the queue empties — and stays closed when work queues again', () => {
    ctl.state.queue = [action({ id: 'w1', summary: 'Add card “Fix login” to “To do”' })];
    const h = harness();
    openPanel(h);
    setQueue();
    expect(h.queryByRole('dialog')).toBeNull();
    // The emptied panel does not pop open uninvited for new work.
    setQueue(action({ id: 'w2', summary: 'Add card “Ship it” to “To do”' }));
    expect(h.queryByRole('dialog')).toBeNull();
  });

  it('focus lands inside the panel when it opens', () => {
    ctl.state.queue = [action({ id: 'w1', summary: 'Add card “Fix login” to “To do”' })];
    const h = harness();
    openPanel(h);
    expect(document.activeElement?.getAttribute('role')).toBe('dialog');
  });
});
