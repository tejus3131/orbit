// The one box for longer text: formatting shows while you type, and Markdown
// is what goes in and out. The editor (components/editor) is a file of its own,
// so that no page waits for it. Until it is here this shows the same text in
// the same place, and takes what is typed as Markdown.
import { Show, createEffect, createSignal, onSettled } from 'solid-js';

import { renderMarkdown } from '../../lib/markdown';
import { createMarkdownContext } from '../../lib/markdown-context';
import type { RichText } from '../editor/RichText';
import type { TextBoxProps } from '../editor/types';
import type { Editor } from '../editor/view';

/** Kept after the first box: every later one starts as an editor. */
let loaded: typeof RichText | undefined;
const load = async () => (loaded ??= (await import('../editor/RichText')).RichText);

export function SmartTextarea(props: TextBoxProps) {
  let box!: HTMLDivElement;
  let editor: Editor | undefined;
  /** What the box holds, also when the parent has not taken it over yet. */
  let latest = '';
  /** Typed into before the editor came: the box then shows the Markdown. */
  let raw = false;
  const [Rich, setRich] = createSignal<typeof RichText | undefined>(undefined);
  const context = createMarkdownContext(props);
  const rows = () => props.rows ?? 3;

  const caretToEnd = () => {
    const selection = window.getSelection();
    selection?.selectAllChildren(box);
    selection?.collapseToEnd();
  };
  const toRaw = () => {
    if (raw || editor) return;
    raw = true;
    if (!latest) return;
    box.textContent = latest;
    caretToEnd();
  };
  const textBefore = (): string | null => {
    const selection = window.getSelection();
    if (!raw || !selection?.rangeCount || !box.contains(selection.anchorNode)) return null;
    const range = selection.getRangeAt(0).cloneRange();
    range.setStart(box, 0);
    return range.toString();
  };

  createEffect(
    () => props.value,
    (value) => {
      if (value === latest) return;
      // While you type, the box is right and not an older value coming back.
      // Emptying it always counts: that is what sending does.
      if (document.activeElement === box && value !== '') return;
      latest = value;
      raw = false;
      if (editor) editor.setValue(value);
      else if (!value) box.textContent = '';
    },
  );
  createEffect(
    () => (Rich() || raw || !props.value ? null : renderMarkdown(props.value, context())),
    (html) => {
      if (html !== null && !raw && !editor) box.innerHTML = html;
    },
  );
  onSettled(() => {
    if (props.autofocus) {
      box.focus();
      caretToEnd();
    }
    const come = (rich: typeof RichText) => {
      // An input method in the middle of a word finishes it first.
      if (composing) box.addEventListener('compositionend', () => come(rich), { once: true });
      else setRich(() => rich);
    };
    let composing = false;
    const composes = (event: Event) => {
      composing = event.type === 'compositionstart';
    };
    box.addEventListener('compositionstart', composes);
    box.addEventListener('compositionend', composes);
    if (loaded) come(loaded);
    // Without it the box stays what it is: a place to write Markdown.
    else
      void load().then(
        (rich) => box.isConnected && come(rich),
        () => {},
      );
  });

  return (
    <div class={['relative', props.class]}>
      <div class="rounded-orb-md border border-orb-line-2 bg-orb-surface focus-within:border-orb-accent-strong">
        <div
          ref={box}
          contenteditable="true"
          role="textbox"
          aria-multiline="true"
          aria-label={props.label ?? props.placeholder}
          data-placeholder={props.placeholder ?? ''}
          class={`prose-card orb-composer overflow-y-auto px-orb-3 py-orb-2 text-orb-base outline-none pointer-coarse:text-base ${
            rows() > 3 ? 'max-h-[50dvh]' : 'max-h-60'
          }`}
          style={{ 'min-height': `calc(${rows()} * 1.5em + 1rem)` }}
          onInput={() => {
            if (editor) return;
            raw = true;
            latest = (box.innerText ?? box.textContent ?? '').replace(/\n$/, '');
            props.onInput(latest);
          }}
          onPaste={(event) => {
            if (editor || event.defaultPrevented) return;
            event.preventDefault();
            toRaw();
            const text = event.clipboardData?.getData('text/plain') ?? '';
            document.execCommand('insertText', false, text);
          }}
          onKeyDown={(event) => {
            if (editor) return;
            if (event.key === 'Enter' && !event.isComposing) {
              event.preventDefault();
              if (event.metaKey || event.ctrlKey || (props.sendOnEnter && !event.shiftKey)) {
                props.onSend?.();
                return;
              }
              toRaw();
              document.execCommand('insertLineBreak');
            } else if (event.key.length === 1 || event.key === 'Backspace') toRaw();
          }}
        />
        {/* As high before the buttons come as after. */}
        <div class="orb-composer-bar flex min-h-9 flex-wrap items-center justify-between gap-x-orb-2 px-orb-1 pb-orb-1 pointer-coarse:min-h-10">
          <Show when={Rich()} keyed fallback={<span />}>
            {(Parts) => (
              <Parts
                {...props}
                box={box}
                start={() => ({ value: latest, caret: textBefore() })}
                onInput={(value) => {
                  latest = value;
                  props.onInput(value);
                }}
                onReady={(ready) => {
                  editor = ready;
                }}
              />
            )}
          </Show>
          <Show when={props.actions}>
            <div
              class="ml-auto flex items-center gap-orb-1"
              // A press must not leave the text first: leaving can save it.
              onMouseDown={(event) => event.preventDefault()}
            >
              {props.actions}
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}
