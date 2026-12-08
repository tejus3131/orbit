// Behaviour of the shared parts: what a keyboard or screen-reader user
// relies on, and the rules a screen should not have to repeat.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { createSignal, flush } from 'solid-js';

import { IconButton } from './Button';
import { Checkbox, Switch } from './Choice';
import { ColorPicker } from './ColorPicker';
import { Dialog } from './Dialog';
import { EntityChip } from './EntityChip';
import { Menu } from './Popover';
import { ErrorState } from './States';
import { Tabs } from './Tabs';
import { TOAST_MS, ToastRegion } from './Toast';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('IconButton and choices', () => {
  it('an icon button is named by its label', () => {
    render(() => <IconButton icon="x" label="Close" />);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('checkbox and switch report the new value', () => {
    const seen: boolean[] = [];
    render(() => (
      <>
        <Checkbox label="Sound" checked={false} onChange={(v) => seen.push(v)} />
        <Switch label="Shortcuts" checked={true} onChange={(v) => seen.push(v)} />
      </>
    ));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sound' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Shortcuts' }));
    expect(seen).toEqual([true, false]);
  });
});

describe('Menu', () => {
  it('choosing an item runs it and returns focus to the button', () => {
    const run = vi.fn();
    render(() => <Menu button="Actions" items={[{ label: 'Finish', onSelect: run }]} />);
    // jsdom has no popover, so the closed menu is read with `hidden`.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Finish', hidden: true }));
    expect(run).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Actions' }));
  });

  it('arrow keys move between items, skipping disabled ones, and wrap', () => {
    const noop = () => {};
    render(() => (
      <Menu
        button="Actions"
        items={[
          { label: 'One', onSelect: noop },
          { label: 'Two', disabled: true, onSelect: noop },
          { label: 'Three', onSelect: noop },
        ]}
      />
    ));
    const menu = screen.getByRole('menu', { hidden: true });
    // jsdom cannot open a popover, and refuses focus inside a closed one.
    menu.removeAttribute('popover');
    const item = (name: string) => screen.getByRole('menuitem', { name, hidden: true });
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('One'));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('Three'));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item('One'));
  });
});

describe('Dialog', () => {
  it('opens and closes with the open prop, and Close asks the owner', () => {
    const [open, setOpen] = createSignal(false);
    const onClose = vi.fn(() => setOpen(false));
    const { container } = render(() => (
      <Dialog open={open()} title="Rename" onClose={onClose}>
        body
      </Dialog>
    ));
    const dialog = container.querySelector('dialog')!;
    expect(dialog.hasAttribute('open')).toBe(false);
    setOpen(true);
    flush();
    expect(dialog.hasAttribute('open')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    flush();
    expect(onClose).toHaveBeenCalled();
    expect(dialog.hasAttribute('open')).toBe(false);
  });
});

describe('ToastRegion', () => {
  it('a plain toast leaves by itself; a failure stays', () => {
    vi.useFakeTimers();
    const dismiss = vi.fn();
    const [toast, setToast] = createSignal({ message: 'Saved', tone: 'plain' as const });
    render(() => <ToastRegion toast={toast()} onDismiss={dismiss} />);
    flush();
    vi.advanceTimersByTime(TOAST_MS);
    expect(dismiss).toHaveBeenCalledOnce();

    dismiss.mockClear();
    setToast({ message: 'Not saved', tone: 'danger' as never });
    flush();
    vi.advanceTimersByTime(TOAST_MS * 2);
    expect(dismiss).not.toHaveBeenCalled();
  });
});

describe('Tabs', () => {
  it('arrow keys select the next tab and wrap', () => {
    const [value, setValue] = createSignal('a');
    render(() => (
      <Tabs
        label="Card"
        value={value()}
        onChange={setValue}
        tabs={[
          { id: 'a', label: 'Details' },
          { id: 'b', label: 'Comments' },
        ]}
      >
        panel
      </Tabs>
    ));
    const list = screen.getByRole('tablist');
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    flush();
    expect(value()).toBe('b');
    expect(screen.getByRole('tab', { name: 'Comments' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    flush();
    expect(value()).toBe('a');
  });
});

describe('ColorPicker', () => {
  it('a preset and the slider both report a hue', () => {
    const seen: number[] = [];
    render(() => <ColorPicker label="Colour" value={95} onChange={(hue) => seen.push(hue)} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Sky' }));
    fireEvent.input(screen.getByRole('slider'), { target: { value: '12' } });
    expect(seen).toEqual([235, 12]);
  });
});

describe('EntityChip and ErrorState', () => {
  it('priority is words and not colour alone', () => {
    render(() => <EntityChip entity={{ kind: 'priority', level: 'urgent' }} />);
    expect(screen.getByText('Urgent')).toBeInTheDocument();
  });

  it('a failure is announced and can be retried', () => {
    const retry = vi.fn();
    render(() => <ErrorState title="No luck" body="Nothing was lost." onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('No luck');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
