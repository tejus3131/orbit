// The picker's promises: typing narrows, arrows and Enter choose, what was
// typed can be added, and Esc drops it. The browser's own popover events are
// sent by hand, because jsdom has no popover.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { Picker } from './Picker';

afterEach(cleanup);

const setup = (over: Partial<Parameters<typeof Picker>[0]> = {}) => {
  const onToggle = vi.fn();
  render(() => (
    <Picker
      label="Add people"
      placeholder="Find…"
      empty="Nobody"
      options={[
        { id: 'a', label: 'Ada' },
        { id: 'b', label: 'Bea' },
        { id: 'c', label: 'Bo' },
      ]}
      chosen={['b']}
      onToggle={onToggle}
      {...over}
    />
  ));
  const button = screen.getByRole('button', { name: 'Add people' });
  const popup = document.getElementById(button.getAttribute('popovertarget')!)!;
  const send = (type: string, newState: string) => {
    fireEvent(popup, Object.assign(new Event(type), { newState }));
    flush();
  };
  send('beforetoggle', 'open');
  const field = popup.querySelector('input')!;
  const type = (value: string) => {
    fireEvent.input(field, { target: { value } });
    flush();
  };
  const press = (key: string) => {
    fireEvent.keyDown(field, { key });
    flush();
  };
  const options = () =>
    [...popup.querySelectorAll('[role=option]')].map((option) => option.textContent);
  return { onToggle, popup, field, type, press, options, send, button };
};

describe('Picker', () => {
  it('ticks what is chosen, narrows, and toggles with the keyboard', () => {
    const h = setup();
    expect(h.popup.querySelector('[aria-selected="true"]')).toHaveTextContent('Bea');
    h.press('Enter'); // nothing is highlighted yet
    expect(h.onToggle).not.toHaveBeenCalled();
    h.type('b');
    expect(h.options()).toEqual(['Bea', 'Bo']);
    h.press('ArrowDown');
    expect(
      document.getElementById(h.field.getAttribute('aria-activedescendant')!),
    ).toHaveTextContent('Bo');
    h.press('Enter');
    expect(h.onToggle).toHaveBeenCalledExactlyOnceWith('c');
    expect(h.field.value).toBe('');
  });

  it('adds what was typed, and says what is wrong with it', async () => {
    const onCreate = vi.fn((typed: string) => (typed === 'bad' ? 'Not that one' : null));
    const h = setup({ createLabel: (typed) => `Add ${typed}`, onCreate });
    h.type('bad');
    expect(h.options()).toEqual(['Add bad']);
    h.press('Enter');
    await vi.waitFor(() => expect(screen.getByRole('alert', { hidden: true })).toBeTruthy());
    expect(h.field.value).toBe('bad');
    h.type('good');
    expect(screen.queryByRole('alert', { hidden: true })).toBeNull();
    h.press('Enter');
    await vi.waitFor(() => expect(h.field.value).toBe(''));
    expect(onCreate).toHaveBeenLastCalledWith('good');
  });

  it('Esc drops what was typed and stays here; leaving adds it where asked', () => {
    const onCreate = vi.fn(() => null);
    const h = setup({ onCreate, createLabel: (typed) => typed, createOnLeave: true });
    h.type('half');
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    h.field.dispatchEvent(event);
    flush();
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(h.button);
    h.send('beforetoggle', 'closed');
    expect(onCreate).not.toHaveBeenCalled();
    h.type('whole');
    h.send('beforetoggle', 'closed');
    expect(onCreate).toHaveBeenCalledExactlyOnceWith('whole');
  });
});
