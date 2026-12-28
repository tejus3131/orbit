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

it('schedules one for a chosen time, and can cancel it', async () => {
  const later = new Date(Date.now() + 3 * 86_400_000).toISOString();
  Object.assign(stubs.mine as object, {
    scheduled: { emoji: '🌴', label: 'On holiday', dnd: true, startsAt: later, clearAt: null },
  });
  render(() => <StatusDialog onClose={() => {}} />);
  fireEvent.click(button('Cancel the scheduled status On holiday'));
  await waitFor(() => expect(stubs.setStatus).toHaveBeenCalledWith({ cancelScheduled: true }));

  fireEvent.click(button(/AFK/));
  await waitFor(() => expect(screen.getByLabelText('Duration')).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Duration'), { target: { value: 'custom' } });
  await waitFor(() => expect(screen.getByLabelText('Start day')).toBeTruthy());
  const year = new Date().getFullYear() + 1;
  fireEvent.input(screen.getByLabelText('Start day'), { target: { value: `${year}-03-02` } });
  await waitFor(() => expect(screen.getByText('The end must be after the start.')).toBeTruthy());
  expect(screen.queryByText('Schedule')).toBeNull();
  fireEvent.input(screen.getByLabelText('End day'), { target: { value: `${year}-03-09` } });
  await waitFor(() => expect(button('Schedule').disabled).toBe(false));
  fireEvent.click(button('Schedule'));
  await waitFor(() => expect(stubs.setStatus).toHaveBeenCalledTimes(2));
  const sent = stubs.setStatus.mock.calls[1]![0];
  expect(new Date(sent.startsAt).getMonth()).toBe(2);
  expect(new Date(sent.clearAt).getDate()).toBe(9);
  expect(sent.minutes).toBeNull();
});
