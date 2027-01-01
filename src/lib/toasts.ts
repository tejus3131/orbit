// The app's one toast (journeys: Intents and feedback): for something you
// could not otherwise tell, may want to undo, or that failed. A newer one
// replaces the last; `⌘Z` runs the newest undo.
import { createSignal } from 'solid-js';

import { track } from './telemetry';

export type ToastData = {
  message: string;
  /** Without one it worked, and shows the tick. `plain` is only news. */
  tone?: 'plain' | 'danger';
  action?: { label: string; run: () => void };
};

const [toast, setToast] = createSignal<ToastData | null>(null, { ownedWrite: true });
export { toast };

export const showToast = (data: ToastData) => setToast(() => data);
export const dismissToast = () => setToast(null);

export function undoLast(): void {
  const current = toast();
  if (!current?.action) return;
  current.action.run();
  track('undo_used', {});
  setToast(null);
}
