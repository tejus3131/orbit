// Set your status (journeys: People P11). One field for the emoji and the text.
// Empty, it lists statuses to pick from; picking one fills the field, and Save
// sets it. Emoji and text go together, or neither (0169).
import { For, Show, createSignal } from 'solid-js';

import { askFirst } from '../../lib/confirm';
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
import { TimeFields } from './TimeFields';
import {
  CLEAR_AFTER,
  CUSTOM,
  KEEP,
  afterLabel,
  endFor,
  firstTimes,
  minutesFor,
  momentLabel,
  readTimes,
} from './clear-after';
import { SUGGESTED, groupsOf } from './to-pick';

/** The button whose answer is awaited: only that one shows it. */
type Pressed = 'save' | 'keep' | 'clear' | 'other';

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
  const [after, setAfter] = createSignal(running ? KEEP : '');
  const first = firstTimes();
  const [start, setStart] = createSignal(first.start);
  const [end, setEnd] = createSignal(first.end);
  const [busy, setBusy] = createSignal<Pressed | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  const hasStatus = Boolean(current?.emoji || current?.label || current?.dnd);
  const label = () => text().trim();
  const empty = () => !emoji() && !text();
  const complete = () => Boolean(emoji() && label());
  /** The chosen start and end, or what is wrong with them. */
  const times = () => (after() === CUSTOM.value && !empty() ? readTimes(start(), end()) : null);
  const problem = () => {
    const now = times();
    return now && 'problem' in now ? now.problem : null;
  };
  const willWait = () => {
    const now = times();
    return Boolean(now && 'startsAt' in now && now.startsAt);
  };
  const cannotSave = () =>
    offline() ||
    busy() !== null ||
    problem() !== null ||
    !(complete() || (empty() && (dnd() || hasStatus)));
  /** What "Save for later" would save; the time left of a running status and a
   *  chosen day are no choice to repeat. */
  const typed = (): StatusPreset => ({
    emoji: emoji(),
    label: label(),
    dnd: dnd(),
    after: after() === KEEP || after() === CUSTOM.value ? '' : after(),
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
    const keep = running ? [{ value: KEEP, label: `Until ${momentLabel(clearAt!)}` }] : [];
    const known = [...keep, ...CLEAR_AFTER, CUSTOM];
    // An agent can save any number of minutes.
    return known.some((one) => one.value === after())
      ? known
      : [...known, { value: after(), label: afterLabel(after()) }];
  };

  const run = async (work: () => Promise<unknown>, close: boolean, pressed: Pressed = 'other') => {
    if (busy()) return;
    setBusy(pressed);
    setError(null);
    try {
      await work();
      if (close) return props.onClose();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not save your status'));
    }
    setBusy(null);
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
          // Read again: the start or the end may have passed since.
          const chosen = times();
          if (chosen && 'problem' in chosen) return setError(chosen.problem);
          const minutes = empty() || chosen ? null : minutesFor(after(), new Date(), clearAt);
          void run(() => setStatus({ ...typed(), minutes, ...chosen }), true, 'save');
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
                                disabled={offline() || busy() !== null}
                                onClick={() =>
                                  askFirst({
                                    title: `Delete “${item.status.label ?? item.status.emoji ?? ''}”?`,
                                    body: 'It leaves your saved statuses. What others see now stays.',
                                    action: 'Delete saved status',
                                    run: () => run(() => deleteStatusPreset(item.index!), false),
                                  })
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
          <Field label="Duration">
            <Select aria-label="Duration" value={after()} options={choices()} onChange={setAfter} />
          </Field>
          <Show when={after() === CUSTOM.value}>
            <TimeFields
              start={start()}
              end={end()}
              onStart={(next) => {
                setEnd(endFor(start(), end(), next));
                setStart(next);
              }}
              onEnd={setEnd}
            />
            <Show when={problem()}>
              <p role="alert" class="text-orb-sm text-orb-danger">
                {problem()}
              </p>
            </Show>
          </Show>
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

        <Show when={myStatus()?.scheduled}>
          {(waiting) => (
            <div class="flex items-center gap-orb-2 rounded-orb-sm bg-orb-bg-2 py-orb-1 pr-orb-1 pl-orb-2 text-orb-sm">
              <span>{waiting().emoji}</span>
              <span class="min-w-0 flex-1">
                <span class="font-medium">{waiting().label}</span>
                <span class="text-orb-text-2">
                  {` starts ${momentLabel(waiting().startsAt)}`}
                  {waiting().clearAt ? `, ends ${momentLabel(waiting().clearAt!)}` : ''}
                  {willWait() ? '. The new one replaces it.' : ''}
                </span>
              </span>
              <IconButton
                icon="x"
                size="sm"
                label={`Cancel the scheduled status ${waiting().label ?? ''}`}
                disabled={offline() || busy() !== null}
                onClick={() => void run(() => setStatus({ cancelScheduled: true }), false)}
              />
            </div>
          )}
        </Show>

        <OfflineNote />
        <Show when={error()}>
          <p role="alert" class="text-orb-sm text-orb-danger">
            {error()}
          </p>
        </Show>
        <div class="flex flex-wrap items-center justify-end gap-orb-2">
          <Show when={complete() && after() !== CUSTOM.value}>
            <Button
              variant="ghost"
              busy={busy() === 'keep'}
              disabled={offline() || busy() !== null || alreadySaved()}
              onClick={() => void run(() => saveStatusPreset(typed()), false, 'keep')}
            >
              {alreadySaved() ? 'Saved for later' : 'Save for later'}
            </Button>
          </Show>
          <Show when={hasStatus}>
            <Button
              variant="secondary"
              busy={busy() === 'clear'}
              disabled={offline() || busy() !== null}
              onClick={() =>
                void run(
                  () => setStatus({ emoji: null, label: null, dnd: false, minutes: null }),
                  true,
                  'clear',
                )
              }
            >
              Clear status
            </Button>
          </Show>
          <Button type="submit" busy={busy() === 'save'} disabled={cannotSave()}>
            {willWait() ? 'Schedule' : 'Save'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
