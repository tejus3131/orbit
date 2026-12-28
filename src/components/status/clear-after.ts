/** The "clear after" choices; minutes null = stays until removed. */
export const CLEAR_AFTER = [
  { value: '', label: "Don't clear" },
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '240', label: '4 hours' },
  { value: 'today', label: 'Today' },
];

/** Offered first while the current status still has time to run. */
export const KEEP = { value: 'keep', label: 'Keep current time' };

/** A choice as minutes from `now`; "today" ends at local midnight, "keep"
 *  at `clearAt`. */
export function minutesFor(
  choice: string,
  now = new Date(),
  clearAt: string | null = null,
): number | null {
  if (choice === '') return null;
  if (choice === KEEP.value) {
    if (!clearAt) return null;
    return Math.max(1, Math.ceil((Date.parse(clearAt) - now.getTime()) / 60_000));
  }
  if (choice !== 'today') return Number(choice);
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return Math.ceil((midnight.getTime() - now.getTime()) / 60_000);
}

/** How a saved choice reads: "1 hour", "Today", or an agent's "45 minutes". */
export function afterLabel(after: string): string {
  return CLEAR_AFTER.find((choice) => choice.value === after)?.label ?? `${after} minutes`;
}
