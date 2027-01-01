// The row of formats. Five are in sight, three on a phone, where Send stands
// beside them; the rest are in one menu.
import type { JSX } from '@solidjs/web';
import { For, createSignal, onSettled } from 'solid-js';

import { buttonClass } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Menu, type MenuItem } from '../ui/Popover';
import { Tooltip } from '../ui/Tooltip';
import type { Format } from './format';
import { keys } from './keys';

type Tool = { kind: Format | 'link'; label: string; keys: string; face: () => JSX.Element };

const TOOLS: Tool[] = [
  {
    kind: 'strong',
    label: 'Bold',
    keys: 'mod+B',
    face: () => <span class="text-orb-md font-bold">B</span>,
  },
  {
    kind: 'em',
    label: 'Italic',
    keys: 'mod+I',
    face: () => <span class="font-serif text-orb-md italic">I</span>,
  },
  { kind: 'link', label: 'Link', keys: 'mod+K', face: () => <Icon name="link" /> },
  {
    kind: 'bullet_list',
    label: 'Bullet list',
    keys: 'mod+shift+8',
    face: () => <Icon name="list" />,
  },
  {
    kind: 'code',
    label: 'Code',
    keys: 'mod+E',
    face: () => <span class="font-mono text-orb-xs">{'</>'}</span>,
  },
];
const MORE: { kind: Format; label: string; keys?: string }[] = [
  { kind: 'heading', label: 'Heading' },
  { kind: 'ordered_list', label: 'Numbered list', keys: 'mod+shift+7' },
  { kind: 'blockquote', label: 'Quote', keys: 'mod+shift+9' },
  { kind: 'code_block', label: 'Code block', keys: 'mod+alt+C' },
  { kind: 'strike', label: 'Strikethrough', keys: 'mod+shift+X' },
];

export function Toolbar(props: {
  active: Set<Format>;
  onFormat: (kind: Format) => void;
  onLink: () => void;
}) {
  let bar!: HTMLDivElement;
  // This comes after the first paint, so there is a window to ask.
  const phone = window.matchMedia?.('(max-width: 599px)');
  const [narrow, setNarrow] = createSignal(phone?.matches ?? false);
  onSettled(() => {
    const change = () => setNarrow(phone.matches);
    phone?.addEventListener('change', change);
    return () => phone?.removeEventListener('change', change);
  });
  const shown = () => (narrow() ? TOOLS.slice(0, 3) : TOOLS);
  const tools = () => [...bar.querySelectorAll<HTMLButtonElement>('button:not([role])')];
  // The row is one stop for the Tab key; the arrows move inside it.
  onSettled(() => tools().forEach((tool, at) => (tool.tabIndex = at ? -1 : 0)));
  const arrows = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const all = tools();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (!by || at < 0) return;
    event.preventDefault();
    all[(at + by + all.length) % all.length]?.focus();
  };
  const items = (): MenuItem[] =>
    [...(narrow() ? (TOOLS.slice(3) as typeof MORE) : []), ...MORE].map((tool) => ({
      label: tool.label,
      icon: props.active.has(tool.kind) ? 'check' : undefined,
      shortcut: tool.keys && keys(tool.keys),
      onSelect: () => props.onFormat(tool.kind),
    }));
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="Formatting"
      class="flex"
      onKeyDown={arrows}
      // A press leaves the caret and the selection in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      <For each={shown()}>
        {(tool) => (
          <Tooltip align="start" text={tool.label} keys={keys(tool.keys)}>
            {(described) => (
              <button
                type="button"
                aria-label={tool.label}
                aria-describedby={described}
                aria-pressed={
                  tool.kind === 'link' ? undefined : props.active.has(tool.kind) ? 'true' : 'false'
                }
                class={[buttonClass('ghost', 'sm'), 'aspect-square px-0 pointer-coarse:min-w-11']}
                onClick={() => (tool.kind === 'link' ? props.onLink() : props.onFormat(tool.kind))}
              >
                {tool.face()}
              </button>
            )}
          </Tooltip>
        )}
      </For>
      <Menu
        button={<Icon name="dots-three" />}
        label="More formats"
        variant="ghost"
        size="sm"
        items={items()}
      />
    </div>
  );
}
