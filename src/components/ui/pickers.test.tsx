// The pickers: what people type as a time, how the keys move, and what a
// calendar shows and refuses.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';

import { DatePicker } from './DatePicker';
import { TimePicker } from './TimePicker';
import { addMonths, readTime, weeksOf } from './times';

afterEach(cleanup);

describe('what counts as a time', () => {
  it.each([
    ['9', '09:00'],
    ['930', '09:30'],
    ['1430', '14:30'],
    ['9.30', '09:30'],
    ['14:30', '14:30'],
    ['2:30 pm', '14:30'],
    ['2:30\u202fPM', '14:30'],
    ['2p', '14:00'],
    ['9 a.m.', '09:00'],
    ['12 am', '00:00'],
    ['12pm', '12:00'],
    ['24:00', null],
    ['9:75', null],
    ['13 pm', null],
    ['soon', null],
    ['', null],
  ])('%s → %s', (typed, time) => expect(readTime(typed)).toBe(time));
});

describe('months', () => {
  it('keep the day, or end with the month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
  });
  it('start on Monday and hold every day', () => {
    const weeks = weeksOf('2027-01-20');
    expect(weeks[0]![0]).toBe('2026-12-28');
    expect(weeks.at(-1)!.at(-1)).toBe('2027-01-31');
    // February 2027 fills exactly four weeks.
    expect(weeksOf('2027-02-10')).toHaveLength(4);
  });
});

function time(value: string, optional = false) {
  const onChange = vi.fn();
  const [now, setNow] = createSignal(value);
  render(() => (
    <TimePicker
      label="Start"
      value={now()}
      optional={optional}
      onChange={(next) => {
        onChange(next);
        setNow(next);
      }}
    />
  ));
  return { onChange, field: screen.getByRole('combobox') as HTMLInputElement };
}

describe('TimePicker', () => {
  it('takes a typed time on Enter, and keeps the form from sending', async () => {
    const { onChange, field } = time('09:00');
    fireEvent.input(field, { target: { value: '2:15 pm' } });
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'));
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(false);
    expect(onChange).toHaveBeenCalledWith('14:15');
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('false'));
    expect(fireEvent.keyDown(field, { key: 'Enter' })).toBe(true);
  });

  it('takes it when the field is left, and brings back the old time for nonsense', async () => {
    const { onChange, field } = time('09:00');
    const before = field.value;
    fireEvent.input(field, { target: { value: 'soon' } });
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.blur(field);
    await waitFor(() => expect(field.value).toBe(before));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('moves with the arrows, and Escape changes nothing', async () => {
    const { onChange, field } = time('09:00');
    fireEvent.click(field);
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('false'));
    fireEvent.click(field);
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('09:30');
  });

  it('can be emptied only where that means something', async () => {
    const { onChange, field } = time('09:00', true);
    fireEvent.input(field, { target: { value: '' } });
    await waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.blur(field);
    expect(onChange).toHaveBeenCalledWith('');
    cleanup();
    const other = time('09:00');
    fireEvent.input(other.field, { target: { value: '' } });
    await waitFor(() => expect(other.field.getAttribute('aria-expanded')).toBe('true'));
    fireEvent.blur(other.field);
    expect(other.onChange).not.toHaveBeenCalled();
  });
});

describe('DatePicker', () => {
  it('shows the month, moves with the keys and refuses days before the first', async () => {
    const onChange = vi.fn();
    render(() => (
      <DatePicker label="Start" value="2027-01-20" min="2027-01-15" onChange={onChange} />
    ));
    const days = within(screen.getByRole('group', { name: 'Days', hidden: true }));
    const stop = () =>
      days.getAllByRole('button', { hidden: true }).find((one) => one.tabIndex === 0);
    expect(stop()?.textContent).toBe('20');
    fireEvent.keyDown(stop()!, { key: 'ArrowDown' });
    await waitFor(() => expect(stop()?.textContent).toBe('27'));
    fireEvent.keyDown(stop()!, { key: 'PageUp' });
    await waitFor(() => expect(stop()?.textContent).toBe('15'));
    expect((days.getByText('14') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(days.getByText('16'));
    expect(onChange).toHaveBeenCalledWith('2027-01-16');
  });
});
