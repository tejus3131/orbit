import { cleanup, fireEvent, render, screen, within, waitFor } from '@solidjs/testing-library';
import { flush } from 'solid-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const stubs = vi.hoisted(() => ({
  mine: null as unknown,
  setStatus: vi.fn(),
  saveStatusPreset: vi.fn(),
  deleteStatusPreset: vi.fn(),
}));
vi.mock('../../lib/status', () => ({ ...stubs, myStatus: () => stubs.mine }));
vi.mock('../../lib/use-offline', () => ({ useOffline: () => () => false }));

import { question } from '../../lib/confirm';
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
  expect(stubs.deleteStatusPreset).not.toHaveBeenCalled();
  flush();
  void question()!.run();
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
  await waitFor(() => expect(screen.getByLabelText(/^Start day:/)).toBeTruthy());
  // Next month's grid always has the 14th and the 15th.
  const pickNext = async (label: string, day: number) => {
    const calendar = screen.getByLabelText(label);
    const inside = within(calendar);
    const month = new Date();
    month.setDate(1);
    month.setMonth(month.getMonth() + 1);
    const name = month.toLocaleDateString([], { month: 'long', year: 'numeric' });
    // On the last day of a month the end is in the next one already.
    if (!inside.queryByText(name)) fireEvent.click(inside.getByLabelText('Next month'));
    await waitFor(() => expect(inside.getByText(name)).toBeTruthy());
    fireEvent.click(inside.getByText(String(day)));
  };
  await pickNext('Start day', 14);
  // The end came along; one before the start is refused.
  await waitFor(() => expect(button('Schedule').disabled).toBe(false));
  await pickNext('End day', 13);
  await waitFor(() => expect(screen.getByText('The end must be after the start.')).toBeTruthy());
  expect(screen.queryByText('Schedule')).toBeNull();
  await pickNext('End day', 15);
  await waitFor(() => expect(button('Schedule').disabled).toBe(false));
  fireEvent.click(button('Schedule'));
  await waitFor(() => expect(stubs.setStatus).toHaveBeenCalledTimes(2));
  const sent = stubs.setStatus.mock.calls[1]![0];
  expect(new Date(sent.startsAt).getDate()).toBe(14);
  expect(new Date(sent.clearAt).getDate()).toBe(15);
  expect(sent.minutes).toBeNull();
});
