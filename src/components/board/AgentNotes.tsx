// What agents keep for their next run, on a card or on a board. Folded away:
// it is written for them, and a person opens it only to look or to correct it.
import { Show, createSignal } from 'solid-js';

import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Textarea } from '../ui/Input';
import { SectionTitle } from '../ui/SectionTitle';
import { FOCUS } from '../ui/styles';
import { loadNotes, saveNotes } from '../../lib/board-outbox/direct-sends';
import { errorCodeOf } from '../../lib/errors/catalogue';
import { useOffline } from '../../lib/use-offline';

import type { AgentNotes as Notes, NotesSubject } from '../../lib/boards';

export function AgentNotes(props: { subject: NotesSubject; canEdit: boolean }) {
  const offline = useOffline();
  const [open, setOpen] = createSignal(false);
  const [notes, setNotes] = createSignal<Notes | null>(null);
  const [draft, setDraft] = createSignal<string | null>(null);
  const [problem, setProblem] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

  const load = async () => {
    setProblem(null);
    try {
      setNotes(await loadNotes(props.subject));
    } catch {
      setProblem('Could not load the notes. Check your connection and try again.');
    }
  };
  const toggle = () => {
    const next = !open();
    setOpen(next);
    // Fresh each time it opens: agents write here while the card is open.
    if (next && draft() === null) void load();
  };
  const save = async () => {
    const text = draft();
    const base = notes();
    if (text === null || !base) return;
    setSaving(true);
    setProblem(null);
    try {
      await saveNotes(props.subject, text, base.version);
      setDraft(null);
      await load();
    } catch (error) {
      if (errorCodeOf(error) === 'CONFLICT') {
        // The draft stays. Saving again is then a choice made knowing it.
        await load();
        setProblem(
          'An agent changed the notes while you were editing. Saving again replaces them.',
        );
      } else setProblem('Could not save the notes. Your text is still here.');
    } finally {
      setSaving(false);
    }
  };
  const written = () => {
    const at = notes()?.updated_at;
    if (!at) return '';
    const by = notes()?.connection_name ?? notes()?.author_name;
    return `${by ? `${by}, ` : ''}${new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
  };

  return (
    <section class="flex flex-col gap-orb-2 text-orb-md" data-agent-notes>
      <SectionTitle
        actions={
          <Show when={open() && notes() && draft() === null && props.canEdit && !offline()}>
            <Button variant="ghost" size="sm" onClick={() => setDraft(notes()?.text ?? '')}>
              Edit
            </Button>
          </Show>
        }
      >
        <button
          type="button"
          aria-expanded={open() ? 'true' : 'false'}
          class={`inline-flex min-h-6 items-center gap-orb-1 rounded-orb-xs pointer-coarse:min-h-11 ${FOCUS}`}
          onClick={toggle}
        >
          Agent notes
          <span class="text-orb-text-3">
            <Icon name={open() ? 'caret-down' : 'caret-right'} />
          </span>
        </button>
      </SectionTitle>
      <Show when={open()}>
        <Show when={problem()}>
          <p role="alert" class="text-orb-danger">
            {problem()}
          </p>
        </Show>
        <Show
          when={notes()}
          fallback={
            <Show when={!problem()}>
              <p class="orb-wait text-orb-text-3">Loading…</p>
            </Show>
          }
        >
          <Show
            when={draft() !== null}
            fallback={
              <>
                <Show
                  when={notes()?.text}
                  fallback={
                    <p class="text-orb-text-2">
                      Nothing yet. Agents keep what their next run needs here.
                    </p>
                  }
                >
                  <pre class="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-orb-sm bg-orb-bg-1 p-orb-3 font-orb-mono text-orb-sm text-orb-text">
                    {notes()?.text}
                  </pre>
                </Show>
                <Show when={written()}>
                  <p class="truncate text-orb-sm text-orb-text-3">{written()}</p>
                </Show>
              </>
            }
          >
            <Textarea
              aria-label="Agent notes"
              rows={10}
              maxlength={20000}
              value={draft() ?? ''}
              onInput={setDraft}
            />
            <div class="flex justify-end gap-orb-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(null);
                  setProblem(null);
                }}
              >
                Cancel
              </Button>
              <Button size="sm" busy={saving()} disabled={offline()} onClick={() => void save()}>
                Save
              </Button>
            </div>
          </Show>
        </Show>
      </Show>
    </section>
  );
}
