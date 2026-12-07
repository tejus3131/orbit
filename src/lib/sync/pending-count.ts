// The app-wide pending-op count (#137 split): one number the offline
// banner and the unload guard read, fed by every live engine.

// ── the app-wide pending count (the offline banner + unload guard, #146) ──
// The same registry, read as one number: a parked card op and an
// in-flight chat message are both the user's unsaved work, and the
// banner's "N changes will sync" counts both.
let pendingTotal = 0;
const pendingListeners = new Set<() => void>();

export function setPendingTotal(total: number): void {
  if (total === pendingTotal) return;
  pendingTotal = total;
  for (const listener of pendingListeners) listener();
}

/** Local in-flight ops across every live engine. Remote provisionals
 * don't count — they are another viewer's work, not this device's. */
export function pendingOpCount(): number {
  return pendingTotal;
}

/** Subscribe to pending-count changes (a Solid signal wraps this in the UI). */
export function onPendingOpCountChange(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => pendingListeners.delete(listener);
}
