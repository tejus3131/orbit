import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const stubs = vi.hoisted(() => ({
  mine: null as unknown,
  setStatus: vi.fn(),
  saveStatusPreset: vi.fn(),
  deleteStatusPreset: vi.fn(),
}));
vi.mock('../../lib/status', () => ({ ...stubs, myStatus: () => stubs.mine }));
vi.mock('../../lib/use-offline', () => ({ useOffline: () => () => false }));

import { StatusDialog } from './StatusDialog';

const saved = (n: number) => ({ emoji: '🚗', label: `Saved ${n}`, dnd: false, after: '30' });

beforeEach(() => {
  vi.clearAllMocks();
  stubs.mine = {
    emoji: null,
    label: null,
    clearAt: null,
    dnd: false,
    presets: Array.from({ length: 12 }, (_, n) => saved(n)),
    recents: [{ emoji: '⏸️', label: 'AFK', dnd: true, after: '45' }],
  };
});
afterEach(cleanup);

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>('button', { name, hidden: true });
const type = (value: string) =>
  fireEvent.input(screen.getByLabelText('Status text'), { target: { value } });

it('shows every saved status, the newest first', () => {
  render(() => <StatusDialog onClose={() => {}} />);
  const rows = screen.getAllByText(/^Saved \d+$/).map((row) => row.textContent);
  expect(rows).toHaveLength(12);
  expect(rows[0]).toBe('Saved 11');
  fireEvent.click(button('Delete saved status Saved 11'));
  expect(stubs.deleteStatusPreset).toHaveBeenCalledWith(11);
});

it('saves only with an emoji and a text', async () => {
  render(() => <StatusDialog onClose={() => {}} />);
  expect(button('Save').disabled).toBe(true);
  type('Lunch');
  await waitFor(() => expect(screen.getByText('Add an emoji to go with it.')).toBeTruthy());
  expect(button('Save').disabled).toBe(true);
  expect(screen.queryByText('Save for later')).toBeNull();
  fireEvent.click(button('Eating'));
  await waitFor(() => expect(button('Save').disabled).toBe(false));
  type('   ');
  await waitFor(() => expect(button('Save').disabled).toBe(true));
});

it('fills the field from a row, with its time and do not disturb', async () => {
  const onClose = vi.fn();
  render(() => <StatusDialog onClose={onClose} />);
  fireEvent.click(button(/AFK/));
  await waitFor(() => expect(button('Save').disabled).toBe(false));
  expect(stubs.setStatus).not.toHaveBeenCalled();
  fireEvent.click(button('Save'));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(stubs.setStatus).toHaveBeenCalledWith({
    emoji: '⏸️',
    label: 'AFK',
    dnd: true,
    after: '45',
    minutes: 45,
  });
});
