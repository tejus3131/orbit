// Set your status (journeys: People P11): an emoji, a line of text, when it
// clears, do not disturb, and one-click presets. Saved at once.
import { For, Show, createSignal } from 'solid-js';

import {
  deleteStatusPreset,
  myStatus,
  saveStatusPreset,
  setStatus,
  type StatusPreset,
} from '../../lib/status';
import { errorMessage } from '../../lib/error-message';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Button, IconButton } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field, Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { CLEAR_AFTER, KEEP, minutesFor } from './clear-after';
import { Icon } from '../ui/Icon';

const EMOJI = ['🌴', '🤒', '🏠', '🎯', '📅', '☕'];

export function StatusDialog(props: { onClose: () => void }) {
  const offline = useOffline();
  // Mounted on open, so these start from the current status.
  const [emoji, setEmoji] = createSignal(myStatus()?.emoji ?? '');
  const [text, setText] = createSignal(myStatus()?.label ?? '');
  const [dnd, setDnd] = createSignal(Boolean(myStatus()?.dnd));
  // Saving an expiring status must not quietly make it permanent.
  const clearAt = myStatus()?.clearAt ?? null;
  const running = clearAt !== null && Date.parse(clearAt) > Date.now();
  const [clearAfter, setClearAfter] = createSignal(running ? KEEP.value : '');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const run = async (work: () => Promise<unknown>, close: boolean) => {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      if (close) return props.onClose();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not save your status'));
    }
    setBusy(false);
  };

  const typed = () => ({
    emoji: emoji().trim() || null,
    label: text().trim() || null,
    dnd: dnd(),
  });
  const apply = (preset: StatusPreset) => run(() => setStatus({ ...preset, minutes: null }), true);

  return (
    <Dialog open title="Your status" onClose={props.onClose}>
      <form
        class="flex flex-col gap-orb-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            () => setStatus({ ...typed(), minutes: minutesFor(clearAfter(), new Date(), clearAt) }),
            true,
          );
        }}
      >
        <div class="flex gap-orb-2">
          <div class="w-16 shrink-0">
            <Input
              aria-label="Status emoji"
              maxlength={4}
              placeholder="🙂"
              value={emoji()}
              onInput={setEmoji}
            />
          </div>
          <div class="min-w-0 flex-1">
            <Input
              aria-label="Status text"
              maxlength={60}
              placeholder="What's happening?"
              value={text()}
              onInput={setText}
            />
          </div>
        </div>
        <div class="flex flex-wrap gap-orb-1">
          <For each={EMOJI}>
            {(choice) => (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={emoji() === choice ? 'true' : 'false'}
                onClick={() => setEmoji(choice)}
              >
                {choice}
              </Button>
            )}
          </For>
        </div>
        <Field label="Clear after">
          <Select
            aria-label="Clear after"
            value={clearAfter()}
            options={running ? [KEEP, ...CLEAR_AFTER] : CLEAR_AFTER}
            onChange={setClearAfter}
          />
        </Field>
        <label class="flex min-h-6 items-center gap-orb-2">
          <input
            type="checkbox"
            data-orb=""
            class="accent-(--orb-accent-strong)"
            checked={dnd()}
            onChange={(event) => setDnd(event.currentTarget.checked)}
          />
          Do not disturb (silences notifications)
        </label>

        <Show when={(myStatus()?.presets.length ?? 0) > 0}>
          <ul class="flex flex-col gap-orb-1" aria-label="Saved statuses">
            <For each={myStatus()?.presets ?? []}>
              {(preset, index) => (
                <li class="flex items-center gap-orb-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={offline() || busy()}
                    onClick={() => void apply(preset)}
                  >
                    {preset.emoji ?? <Icon name="chat-circle" />} {preset.label}
                    {preset.dnd ? ' · do not disturb' : ''}
                  </Button>
                  <IconButton
                    icon="x"
                    size="sm"
                    label={`Delete saved status ${preset.label ?? preset.emoji ?? ''}`}
                    disabled={offline() || busy()}
                    onClick={() => void run(() => deleteStatusPreset(index()), false)}
                  />
                </li>
              )}
            </For>
          </ul>
        </Show>

        <OfflineNote />
        <Show when={error()}>
          <p role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </p>
        </Show>
        <div class="flex flex-wrap items-center justify-end gap-orb-2">
          <Show when={typed().emoji || typed().label}>
            <Button
              variant="ghost"
              disabled={offline() || busy()}
              onClick={() => void run(() => saveStatusPreset(typed()), false)}
            >
              Save as preset
            </Button>
          </Show>
          <Show when={myStatus()?.emoji || myStatus()?.label || myStatus()?.dnd}>
            <Button
              variant="secondary"
              disabled={offline() || busy()}
              onClick={() =>
                void run(
                  () => setStatus({ emoji: null, label: null, dnd: false, minutes: null }),
                  true,
                )
              }
            >
              Clear status
            </Button>
          </Show>
          <Button type="submit" disabled={offline() || busy()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
