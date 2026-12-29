// Days ('2027-01-04') and times ('14:30') as the pickers hold them, how they
// read, and what people type.
const two = (value: number) => String(value).padStart(2, '0');

export const dayOf = (at: Date): string =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;

export function dateOf(day: string): Date | null {
  const at = new Date(`${day}T00:00`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** "Mon, 4 Jan", or "4 Jan 2027" in another year; in the reader's own order. */
export function dayLabel(day: string, now = new Date()): string {
  const at = dateOf(day);
  if (!at) return '';
  const rest = at.getFullYear() === now.getFullYear() ? 'weekday' : 'year';
  return at.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(rest === 'year' ? { year: 'numeric' } : { weekday: 'short' }),
  });
}

export const addDays = (day: string, days: number): string => {
  const at = dateOf(day)!;
  at.setDate(at.getDate() + days);
  return dayOf(at);
};

/** The same day of another month, or its last one: 31 Jan → 28 Feb. */
export function addMonths(day: string, months: number): string {
  const at = dateOf(day)!;
  const wanted = at.getDate();
  at.setDate(1);
  at.setMonth(at.getMonth() + months);
  const last = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
  at.setDate(Math.min(wanted, last));
  return dayOf(at);
}

/** Monday to Sunday rows that hold the month of `day`. */
export function weeksOf(day: string): string[][] {
  const first = dateOf(day)!;
  first.setDate(1);
  const month = first.getMonth();
  first.setDate(1 - ((first.getDay() + 6) % 7));
  const weeks: string[][] = [];
  let start = dayOf(first);
  do {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)));
    start = addDays(start, 7);
  } while (dateOf(start)!.getMonth() === month);
  return weeks;
}

/** The half hours of a day. */
export const HALF_HOURS = Array.from(
  { length: 48 },
  (_, index) => `${two(Math.floor(index / 2))}:${index % 2 ? '30' : '00'}`,
);

/** "2:30 pm" or "14:30", as the reader's language writes it. */
export function timeLabel(time: string): string {
  const [hour, minute] = time.split(':').map(Number);
  if (hour === undefined || minute === undefined || Number.isNaN(hour + minute)) return '';
  return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** What was typed as a time: "9", "930", "9.30", "2:30 pm", "14:30"; else null. */
export function readTime(text: string): string | null {
  const parts = /^(\d{1,2})(?:[:. ]?(\d{2}))?\s*(?:([ap])\.?\s?(?:m\.?)?)?$/i.exec(text.trim());
  if (!parts) return null;
  let hour = Number(parts[1]);
  const minute = Number(parts[2] ?? 0);
  const half = parts[3]?.toLowerCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  }
  return hour > 23 || minute > 59 ? null : `${two(hour)}:${two(minute)}`;
}
