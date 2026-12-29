import { dayOf } from '../ui/times';

/** The durations; minutes null = stays until removed. */
export const CLEAR_AFTER = [
  { value: '', label: "Don't clear" },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '240', label: '4 hours' },
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
];

/** A start and an end of their own. */
export const CUSTOM = { value: 'custom', label: 'Choose a start and end time…' };

/** The current status still has time to run, and keeps it. */
export const KEEP = 'keep';

/** A choice as minutes from `now`; "today" ends at local midnight, "week" with
 *  Sunday, "keep" at `clearAt`. */
export function minutesFor(
  choice: string,
  now = new Date(),
  clearAt: string | null = null,
): number | null {
  if (choice === '') return null;
  if (choice === KEEP) {
    if (!clearAt) return null;
    return Math.max(1, Math.ceil((Date.parse(clearAt) - now.getTime()) / 60_000));
  }
  if (choice !== 'today' && choice !== 'week') return Number(choice);
  const end = new Date(now);
  // getDay: Sunday is 0, and is the last day of the week here.
  if (choice === 'week') end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
  end.setHours(24, 0, 0, 0);
  return Math.ceil((end.getTime() - now.getTime()) / 60_000);
}

/** How a saved choice reads: "1 hour", "Today", or an agent's "45 minutes". */
export function afterLabel(after: string): string {
  return CLEAR_AFTER.find((choice) => choice.value === after)?.label ?? `${after} minutes`;
}

/** A moment as people say it: "today, 14:30", "tomorrow, 09:00", "Mon 4 Jan, 09:00". */
export function momentLabel(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = (date: Date) => new Date(date).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return `today, ${time}`;
  if (days === 1) return `tomorrow, ${time}`;
  const date = at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return `${date}, ${time}`;
}

const two = (value: number) => String(value).padStart(2, '0');

/** The values of a date and a time field, in local time. */
export type Fields = { date: string; time: string };

export const fieldsOf = (at: Date): Fields => ({
  date: dayOf(at),
  time: `${two(at.getHours())}:${two(at.getMinutes())}`,
});

/** Now, to the next full hour tomorrow. */
export function firstTimes(now = new Date()): { start: Fields; end: Fields } {
  const end = new Date(now);
  end.setDate(end.getDate() + 1);
  end.setHours(end.getHours() + 1, 0, 0, 0);
  return { start: fieldsOf(now), end: fieldsOf(end) };
}

/** The end that goes with a new start: a start at or past the end takes the end
 *  along, so they stay as far apart as they were. */
export function endFor(start: Fields, end: Fields, next: Fields): Fields {
  const at = (fields: Fields) => new Date(`${fields.date}T${fields.time}`).getTime();
  const gap = at(end) - at(start);
  if (!(gap > 0) || !(at(next) >= at(end))) return end;
  return fieldsOf(new Date(at(next) + gap));
}

/** The chosen times for the server, or what is wrong with them. A start that has
 *  passed means now. */
export function readTimes(
  start: Fields,
  end: Fields,
  now = new Date(),
): { startsAt: string | null; clearAt: string } | { problem: string } {
  const from = new Date(`${start.date}T${start.time}`);
  const to = new Date(`${end.date}T${end.time}`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return { problem: 'Choose a day and a time for both.' };
  }
  if (to <= from) return { problem: 'The end must be after the start.' };
  if (to <= now) return { problem: 'The end has already passed.' };
  return { startsAt: from > now ? from.toISOString() : null, clearAt: to.toISOString() };
}
