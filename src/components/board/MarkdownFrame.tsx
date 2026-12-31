// Write and Preview around a Markdown box, with the buttons for people who do
// not know Markdown by heart.
import type { JSX } from '@solidjs/web';
import { For, Show, createSignal, createUniqueId } from 'solid-js';

import type { Format } from '../../lib/markdown-format';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';

const TOOLS: { kind: Format; label: string; face: () => JSX.Element }[] = [
  { kind: 'heading', label: 'Heading', face: () => <span class="font-semibold">H</span> },
  { kind: 'bold', label: 'Bold', face: () => <span class="font-bold">B</span> },
  { kind: 'italic', label: 'Italic', face: () => <span class="font-serif italic">I</span> },
  { kind: 'quote', label: 'Quote', face: () => <span class="font-serif font-bold">”</span> },
  { kind: 'code', label: 'Code', face: () => <span class="font-mono text-orb-xs">{'<>'}</span> },
  { kind: 'link', label: 'Link', face: () => <Icon name="link" /> },
  { kind: 'bullets', label: 'Bullets', face: () => <span>•–</span> },
  { kind: 'numbers', label: 'Numbering', face: () => <span class="tabular-nums">1.</span> },
];

export function MarkdownFrame(props: {
  /** The text as HTML, asked for only while the preview shows. */
  html: () => string;
  empty: boolean;
  minHeight: string;
  onFormat: (kind: Format) => void;
  /** Put the caret back into the text. */
  onWrite: () => void;
  children: JSX.Element;
}) {
  const [wantsPreview, setPreview] = createSignal(false);
  // An empty box is for writing: also after a message was sent from here.
  const preview = () => wantsPreview() && !props.empty;
  const base = createUniqueId();
  const show = (next: boolean) => {
    // The tab takes the focus before the box hides: a box that hides with the
    // focus in it reads as leaving the editor, and that saves and closes it.
    document.getElementById(`${base}-${next ? 'preview' : 'write'}`)?.focus();
    setPreview(next);
    if (!next) requestAnimationFrame(() => props.onWrite());
  };
  const tab = (id: 'write' | 'preview', label: string) => {
    const selected = () => preview() === (id === 'preview');
    return (
      <button
        type="button"
        role="tab"
        id={`${base}-${id}`}
        aria-selected={selected() ? 'true' : 'false'}
        aria-controls={`${base}-panel`}
        tabindex={selected() ? 0 : -1}
        disabled={id === 'preview' && props.empty}
        class={[
          'h-6 rounded-orb-xs px-orb-2 text-orb-xs font-medium disabled:opacity-50 pointer-coarse:h-11',
          selected() ? 'bg-orb-sel text-orb-text' : 'text-orb-text-2 enabled:hover:text-orb-text',
          FOCUS,
        ]}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => show(id === 'preview')}
      >
        {label}
      </button>
    );
  };
  /** Arrow keys inside the tabs or the buttons, which are one tab stop each. */
  const arrows = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!by) return;
    const all = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    event.preventDefault();
    all[(at + by + all.length) % all.length]?.focus();
  };

  return (
    <div class="rounded-orb-md border border-orb-line-2 focus-within:border-orb-accent-strong">
      <div class="flex items-center gap-orb-2 border-b border-orb-line px-1 py-1">
        <div role="tablist" aria-label="Text" class="flex shrink-0" onKeyDown={arrows}>
          {tab('write', 'Write')}
          {tab('preview', 'Preview')}
        </div>
        {/* Kept in its place while the preview shows, so nothing moves. */}
        <div class={['min-w-0 flex-1 overflow-x-auto', { invisible: preview() }]}>
          <div role="toolbar" aria-label="Formatting" class="ml-auto flex w-max" onKeyDown={arrows}>
            <For each={TOOLS}>
              {(tool, index) => (
                <button
                  type="button"
                  title={tool.label}
                  aria-label={tool.label}
                  tabindex={index() === 0 ? 0 : -1}
                  class={`flex h-6 min-w-6 items-center justify-center rounded-orb-xs px-1 text-orb-sm text-orb-text-2 hover:bg-orb-bg-2 hover:text-orb-text pointer-coarse:h-11 pointer-coarse:min-w-9 focus-visible:-outline-offset-2 ${FOCUS}`}
                  // The selection stays in the text.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => props.onFormat(tool.kind)}
                >
                  {tool.face()}
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
      <div
        id={`${base}-panel`}
        role="tabpanel"
        class="grid grid-cols-1"
        aria-labelledby={`${base}-${preview() ? 'preview' : 'write'}`}
      >
        {/* Both lie in the same place, so the box keeps its size. Hidden, not
            gone: the caret and undo are still there on return. */}
        <div class={['col-start-1 row-start-1 min-w-0', { invisible: preview() }]}>
          {props.children}
        </div>
        <Show when={preview()}>
          <div
            tabindex={0}
            class={`prose-card col-start-1 row-start-1 min-w-0 max-h-96 overflow-y-auto px-3 py-2 text-left text-sm leading-relaxed ${FOCUS}`}
            style={{ 'min-height': props.minHeight }}
            data-markdown-preview
            // A link would leave the text behind unsaved.
            onClick={(event) => {
              if (event.target.closest('a')) event.preventDefault();
            }}
            // oxlint-disable-next-line solid/no-innerhtml -- renderMarkdown() sanitizes (DOMPurify)
            innerHTML={props.html()}
          />
        </Show>
      </div>
    </div>
  );
}
