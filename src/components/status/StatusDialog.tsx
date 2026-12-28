// Set your status (journeys: People P11). One field for the emoji and the text.
// Empty, it lists statuses to pick from; picking one fills the field, and Save
// sets it. Emoji and text go together, or neither (0169).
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
import { Field } from '../ui/Input';
import { Select } from '../ui/Select';
import { EmojiPicker } from './EmojiPicker';
import { CLEAR_AFTER, KEEP, afterLabel, minutesFor } from './clear-after';
import { SUGGESTED, groupsOf } from './to-pick';

export function StatusDialog(props: { onClose: () => void }) {
  const offline = useOffline();
  let field!: HTMLInputElement;
  // Mounted on open, so these start from the current status.
  const current = myStatus();
  const [emoji, setEmoji] = createSignal(current?.emoji ?? '');
  const [text, setText] = createSignal(current?.label ?? '');
  const [dnd, setDnd] = createSignal(Boolean(current?.dnd));
  // Saving an expiring status must not quietly make it permanent.
  const clearAt = current?.clearAt ?? null;
  const running = clearAt !== null && Date.parse(clearAt) > Date.now();
  const [after, setAfter] = createSignal(running ? KEEP.value : '');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  const hasStatus = Boolean(current?.emoji || current?.label || current?.dnd);
  const label = () => text().trim();
  const empty = () => !emoji() && !text();
  const complete = () => Boolean(emoji() && label());
  const cannotSave = () =>
    offline() || busy() || !(complete() || (empty() && (dnd() || hasStatus)));
  /** What "Save for later" would save; the time left of a running status is
   *  no choice to repeat. */
  const typed = (): StatusPreset => ({
    emoji: emoji(),
    label: label(),
    dnd: dnd(),
    after: after() === KEEP.value ? '' : after(),
  });
  const alreadySaved = () => {
    const now = typed();
    return Boolean(
      myStatus()?.presets.some(
        (one) =>
          one.emoji === now.emoji &&
          one.label === now.label &&
          one.dnd === now.dnd &&
          (one.after ?? '') === now.after,
      ),
    );
  };
  const choices = () => {
    const known = running ? [KEEP, ...CLEAR_AFTER] : CLEAR_AFTER;
    // An agent can save any number of minutes.
    return known.some((one) => one.value === after())
      ? known
      : [...known, { value: after(), label: afterLabel(after()) }];
  };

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
  const fill = (status: StatusPreset) => {
    setEmoji(status.emoji ?? '');
    setText(status.label ?? '');
    setDnd(status.dnd);
    setAfter(status.after ?? '');
    setError(null);
    field.focus();
  };

  return (
    <Dialog open title="Set a status" onClose={props.onClose}>
      <form
        class="flex flex-col gap-orb-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (cannotSave()) return;
          const minutes = empty() ? null : minutesFor(after(), new Date(), clearAt);
          void run(() => setStatus({ ...typed(), minutes }), true);
        }}
      >
        <div class="flex items-center gap-orb-1 rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-1 py-orb-1 focus-within:border-orb-accent-strong">
          <EmojiPicker value={emoji()} onPick={setEmoji} />
          <input
            ref={field}
            data-orb=""
            aria-label="Status text"
            maxlength={60}
            placeholder="What's your status?"
            value={text()}
            onInput={(event) => setText(event.currentTarget.value)}
            class="h-(--orb-control-md) min-w-0 flex-1 bg-transparent text-orb-md text-orb-text outline-none placeholder:text-orb-text-3 pointer-coarse:text-base"
          />
          <Show when={!empty()}>
            <IconButton
              icon="x"
              size="sm"
              label="Empty the field"
              onClick={() => fill({ emoji: '', label: '', dnd: dnd() })}
            />
          </Show>
        </div>

        <Show
          when={!empty()}
          fallback={
            <div class="-mx-1 flex max-h-[50dvh] flex-col gap-orb-4 overflow-y-auto px-1">
              <For each={groupsOf(myStatus(), SUGGESTED)}>
                {(group) => (
                  <section>
                    <h3 class="mb-orb-1 text-orb-sm font-medium text-orb-text-3">{group.title}</h3>
                    <ul>
                      <For each={group.items}>
                        {(item) => (
                          <li class="flex items-center">
                            <button
                              type="button"
                              class="flex min-h-8 min-w-0 flex-1 items-center gap-orb-2 rounded-orb-sm px-orb-1 text-left text-orb-md outline-none hover:bg-orb-bg-2 focus-visible:bg-orb-sel pointer-coarse:min-h-11"
                              onClick={() => fill(item.status)}
                            >
                              <span class="w-6 shrink-0 text-center text-orb-lg">
                                {item.status.emoji}
                              </span>
                              <span class="truncate">
                                <span class="font-medium">{item.status.label ?? 'No text'}</span>
                                <span class="text-orb-text-2">
                                  {item.status.after ? ` — ${afterLabel(item.status.after)}` : ''}
                                  {item.status.dnd ? ' · do not disturb' : ''}
                                </span>
                              </span>
                            </button>
                            <Show when={item.index !== undefined}>
                              <IconButton
                                icon="x"
                                size="sm"
                                label={`Delete saved status ${item.status.label ?? item.status.emoji ?? ''}`}
                                disabled={offline() || busy()}
                                onClick={() =>
                                  void run(() => deleteStatusPreset(item.index!), false)
                                }
                              />
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </section>
                )}
              </For>
            </div>
          }
        >
          <Show when={!complete()}>
            <p class="text-orb-sm text-orb-text-2">
              {emoji() ? 'Add a text to go with it.' : 'Add an emoji to go with it.'}
            </p>
          </Show>
          <Field label="Clear after">
            <Select
              aria-label="Clear after"
              value={after()}
              options={choices()}
              onChange={setAfter}
            />
          </Field>
        </Show>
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

        <OfflineNote />
        <Show when={error()}>
          <p role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </p>
        </Show>
        <div class="flex flex-wrap items-center justify-end gap-orb-2">
          <Show when={complete()}>
            <Button
              variant="ghost"
              disabled={offline() || busy() || alreadySaved()}
              onClick={() => void run(() => saveStatusPreset(typed()), false)}
            >
              {alreadySaved() ? 'Saved for later' : 'Save for later'}
            </Button>
          </Show>
          <Show when={hasStatus}>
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
          <Button type="submit" disabled={cannotSave()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
