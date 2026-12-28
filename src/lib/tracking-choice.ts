// What someone answered about full tracking, kept in this browser (ADR-0038).
// Until there is an answer, usage is only counted without cookies or an id.
// The answer drives posthog-js through onTrackingChoice (lib/telemetry.ts).
import { getRequestEvent } from '@solidjs/web';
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

/** Where the law wants a yes before anything is stored on the device: the
 *  EEA, the UK and Switzerland. */
const ASK_FIRST = new Set(
  (
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
    // Their territories that Cloudflare names on their own.
    'AX GF GP MF MQ RE YT ' +
    'IS LI NO GB GI GG JE IM CH'
  ).split(' '),
);

/** An unknown country counts as one where we must ask. */
export function mustAskFirst(country: string | null | undefined): boolean {
  return !country || !/^[A-Z]{2}$/.test(country) || country === 'XX' || ASK_FIRST.has(country);
}

/** Whether this visitor must be asked first; not knowing means yes. Only the
 *  notice needs it, and only while there is no answer. */
export const visitorMustBeAsked = (): Promise<boolean> => askTrackingFirst().catch(() => true);

async function askTrackingFirst(): Promise<boolean> {
  'use server';
  return mustAskFirst(getRequestEvent()?.request.headers.get('cf-ipcountry'));
}

const [open, setOpen] = createSignal(false);
/** The notice is on screen, so the other corner cards wait. */
export const trackingNoticeOpen = open;
export const setTrackingNoticeOpen = (next: boolean): void => {
  setOpen(next);
};
