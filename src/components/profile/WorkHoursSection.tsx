// Extracted from the profile route (card #137): the work-hours panel —
// when set, notifications outside the window narrow to direct mentions
// (statuses and DND live in the account menu). Owns its signals and the
// status read/save ops; the route just mounts it.
import { For, Show, createEffect, createSignal } from 'solid-js';

import { getMyStatus, setWorkHours } from '../../lib/status';
import { track } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button } from '../ui/Button';
import { FOCUS } from '../ui/styles';
import { TimePicker } from '../ui/TimePicker';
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
      track('setting_changed', { setting: 'work_hours', value: valid });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Work hours"
      hint={
        <>
          Outside these hours Orbit itself only speaks up when somebody names you, answers you or
          sends you a direct message. The rest waits in your list. Notifications to your devices
          still come; a status with do not disturb stops them.
        </>
      }
    >
      <Show when={loaded()}>
        <div class="flex flex-wrap items-center gap-orb-2">
          <span class="w-28">
            <TimePicker
              label="Work hours start"
              value={start()}
              optional
              disabled={offline()}
              onChange={setStart}
            />
          </span>
          <span class="text-orb-text-3">to</span>
          <span class="w-28">
            <TimePicker
              label="Work hours end"
              value={end()}
              optional
              disabled={offline()}
              onChange={setEnd}
            />
          </span>
          <span role="group" aria-label="Work days" class="flex flex-wrap gap-orb-1">
            <For each={DAYS}>
              {(day) => (
                <button
                  type="button"
                  disabled={offline()}
                  aria-pressed={days().includes(day.value) ? 'true' : 'false'}
                  class={[
                    'h-(--orb-control-md) rounded-orb-sm border px-orb-2 text-orb-sm font-medium disabled:opacity-50 pointer-coarse:min-h-11',
                    FOCUS,
                    days().includes(day.value)
                      ? 'border-orb-accent-strong bg-orb-sel text-orb-text'
                      : 'border-orb-line-2 text-orb-text-2 hover:bg-orb-bg-2',
                  ]}
                  onClick={() => toggleDay(day.value)}
                >
                  {day.label}
                </button>
              )}
            </For>
          </span>
        </div>
        <div class="mt-orb-3 flex items-center gap-orb-2">
          <Button
            variant="secondary"
            busy={busy()}
            disabled={offline()}
            onClick={() => void save()}
          >
            {busy() ? 'Saving…' : 'Save hours'}
          </Button>
          <OfflineNote />
        </div>
        <Show when={saved()}>
          <p role="status" class="orb-done mt-orb-2 text-orb-success">
            Saved
          </p>
        </Show>
      </Show>
    </Section>
  );
}
