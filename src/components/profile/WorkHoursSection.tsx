// Extracted from the profile route (card #137): the work-hours panel —
// when set, notifications outside the window narrow to direct mentions
// (statuses and DND live in the account menu). Owns its signals and the
// status read/save ops; the route just mounts it.
import { For, Show, createEffect, createSignal } from 'solid-js';

import { getMyStatus, setWorkHours } from '../../lib/status';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Section } from './Section';

export function WorkHoursSection() {
  // Work hours are a server setting (notification routing) — offline
  // the inputs disable and say why; the saved window keeps showing.
  const offline = useOffline();
  const [start, setStart] = createSignal('');
  const [end, setEnd] = createSignal('');
  const [days, setDays] = createSignal<number[]>([]);
  const [busy, setBusy] = createSignal(false);
  const [saved, setSaved] = createSignal(false);
  const [loaded, setLoaded] = createSignal(false);

  const DAYS: { value: number; label: string }[] = [
    { value: 1, label: 'Mon' },
    { value: 2, label: 'Tue' },
    { value: 3, label: 'Wed' },
    { value: 4, label: 'Thu' },
    { value: 5, label: 'Fri' },
    { value: 6, label: 'Sat' },
    { value: 7, label: 'Sun' },
  ];

  // #261 — the status read is offline-wrapped (status.ts): offline it
  // serves the saved copy (the predownload keeps one), so the window
  // still paints. The verdict rides the compute so the read re-runs by
  // itself when the connection returns; a device with nothing saved
  // keeps the section quiet — never an unhandled rejection.
  createEffect(
    () => offline(),
    () => {
      void getMyStatus()
        .then((status) => {
          setStart(status.workStart ?? '');
          setEnd(status.workEnd ?? '');
          setDays(status.workdays);
          setLoaded(true);
        })
        .catch(() => undefined);
    },
  );

  const toggleDay = (day: number) => {
    setDays((current) =>
      current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort(),
    );
  };

  const save = async () => {
    if (busy()) return;
    setBusy(true);
    setSaved(false);
    try {
      const valid = /^\d{2}:\d{2}$/.test(start()) && /^\d{2}:\d{2}$/.test(end());
      await setWorkHours(
        valid && start() && end()
          ? { start: start(), end: end(), workdays: days().length > 0 ? days() : [1, 2, 3, 4, 5] }
          : { start: null, end: null, workdays: [1, 2, 3, 4, 5] },
      );
      setSaved(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Work hours">
      <p class="text-sm text-neutral-500 dark:text-neutral-400">
        During work hours you get all notifications; outside them only direct mentions toast
        (everything still lands in the bell). Leave empty for notifications around the clock.
      </p>
      <Show when={loaded()}>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <input
            type="time"
            aria-label="Work hours start"
            disabled={offline()}
            class="rounded-lg border border-neutral-200 bg-transparent px-2 py-1 text-sm disabled:opacity-50 dark:border-neutral-700"
            value={start()}
            onInput={(event) => setStart(event.currentTarget.value)}
          />
          <span class="text-xs text-neutral-400">to</span>
          <input
            type="time"
            aria-label="Work hours end"
            disabled={offline()}
            class="rounded-lg border border-neutral-200 bg-transparent px-2 py-1 text-sm disabled:opacity-50 dark:border-neutral-700"
            value={end()}
            onInput={(event) => setEnd(event.currentTarget.value)}
          />
          <span class="ml-1 flex flex-wrap gap-1">
            <For each={DAYS}>
              {(day) => (
                <button
                  type="button"
                  disabled={offline()}
                  class={`rounded-lg px-2 py-1 text-[11px] font-medium disabled:opacity-50 ${
                    days().includes(day.value)
                      ? 'bg-indigo-600 text-white'
                      : 'bg-neutral-100 text-neutral-500 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-700'
                  }`}
                  onClick={() => toggleDay(day.value)}
                >
                  {day.label}
                </button>
              )}
            </For>
          </span>
          <button
            type="button"
            disabled={busy() || offline()}
            class="ml-auto rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            onClick={() => void save()}
          >
            {busy() ? 'Saving…' : 'Save hours'}
          </button>
          <OfflineNote />
        </div>
        <Show when={saved()}>
          <p class="mt-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">Saved ✓</p>
        </Show>
      </Show>
    </Section>
  );
}
