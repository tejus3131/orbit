/** The "clear after" choices; minutes null = stays until removed. */
export const CLEAR_AFTER = [
  { value: '', label: "Don't clear" },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '240', label: '4 hours' },
  { value: 'today', label: 'Today' },
];

/** A choice as minutes from `now`; "today" ends at local midnight. */
export function minutesFor(choice: string, now = new Date()): number | null {
  if (choice === '') return null;
  if (choice !== 'today') return Number(choice);
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.ceil((midnight.getTime() - now.getTime()) / 60_000);
}
