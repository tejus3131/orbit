// Quick add (W4): Enter creates and keeps the box, Ctrl+Enter also opens,
// Esc leaves, and unfinished text survives a remount.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { focusQuickAdd, QuickAdd } from './QuickAdd';

const harness = () => {
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  const utils = render(() => <QuickAdd listId="l1" onSubmit={onSubmit} onClose={onClose} />);
  const field = () => utils.getByPlaceholderText('Card title…') as HTMLTextAreaElement;
  const type = (text: string) => {
    fireEvent.input(field(), { target: { value: text } });
    flush();
  };
  return { ...utils, onSubmit, onClose, field, type };
};

describe('QuickAdd', () => {
  beforeEach(() => {
    sessionStorage.clear();
    document.body.replaceChildren(); // earlier renders stay mounted
  });

  it('adds one card per Enter and stays ready for the next', () => {
    const h = harness();
    h.type('  First  ');
    fireEvent.keyDown(h.field(), { key: 'Enter' });
    flush();
    expect(h.onSubmit).toHaveBeenLastCalledWith('First', false);
    expect(h.field().value).toBe('');
    fireEvent.keyDown(h.field(), { key: 'Enter' });
    expect(h.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('opens the card on Ctrl+Enter and leaves on Escape', () => {
    const h = harness();
    h.type('Second');
    fireEvent.keyDown(h.field(), { key: 'Enter', ctrlKey: true });
    expect(h.onSubmit).toHaveBeenLastCalledWith('Second', true);
    fireEvent.keyDown(h.field(), { key: 'Escape' });
    expect(h.onClose).toHaveBeenCalledOnce();
  });

  it('takes focus every time it opens, and again on request', async () => {
    const first = harness();
    await vi.waitFor(() => expect(document.activeElement).toBe(first.field()));
    first.unmount();
    const again = harness();
    await vi.waitFor(() => expect(document.activeElement).toBe(again.field()));
    again.field().blur();
    expect(focusQuickAdd('l1')).toBe(true);
    expect(document.activeElement).toBe(again.field());
    expect(focusQuickAdd('other')).toBe(false);
  });

  it('keeps unfinished text for the next time the box opens', () => {
    const first = harness();
    first.type('half a thought');
    first.unmount();
    expect(harness().field().value).toBe('half a thought');
  });
});
