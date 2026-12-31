// What this browser holds about being recorded (ADR-0044). Signed in, it follows
// the account's answer (TrackingNotice); signed out, it is the answer.
// Until there is an answer, usage is only counted without cookies or an id.
// The answer drives posthog-js through onTrackingChoice (lib/telemetry.ts).
import { createSignal } from 'solid-js';

export type TrackingChoice = 'on' | 'off';

const KEY = 'orbit:tracking';

const parse = (value: string | null): TrackingChoice | null =>
  value === 'on' || value === 'off' ? value : null;

/** The stored answer. A browser that blocks storage has none, so it stays
 *  on anonymous counting. */
export function readTrackingChoice(): TrackingChoice | null {
  try {
    return parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

const listeners = new Set<(choice: TrackingChoice | null) => void>();

const [shown, setShown] = createSignal<TrackingChoice | null | undefined>(undefined);
/** The answer to show: undefined until the page has looked, null when there is
 *  none yet. The server never knows it, so it is read after the page mounts. */
export const trackingChoice = shown;

export function loadTrackingChoice(): void {
  setShown(readTrackingChoice());
}

export function chooseTracking(choice: TrackingChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // The answer holds for this page; the next one asks again.
  }
  setShown(choice);
  for (const listener of listeners) listener(choice);
}

/** Hear every new answer, including one given in another tab. */
export function onTrackingChoice(listener: (choice: TrackingChoice | null) => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    const choice = parse(event.newValue);
    setShown(choice);
    listener(choice);
  };
  listeners.add(listener);
  addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    removeEventListener('storage', onStorage);
  };
}

const [open, setOpen] = createSignal(false);
/** The notice is on screen, so the other corner cards wait. */
export const trackingNoticeOpen = open;
export const setTrackingNoticeOpen = (next: boolean): void => {
  setOpen(next);
};
