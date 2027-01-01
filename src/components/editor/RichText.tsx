// Everything of the text box that comes after its first paint: the editor on
// the element SmartTextarea shows, its toolbar, menus and the link dialog.
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';

import { useEntities } from '../../lib/entity-store';
import type { ReferenceKind } from '../../lib/reference-kinds';
import { isSafeAddress } from './address';
import { buttonClass, Button } from '../ui/Button';
import { place, POPUP } from '../ui/Popover';
import type { Format } from './format';
import { LinkDialog } from './LinkDialog';
import { createNames, type Option } from './mentions';
import { Toolbar } from './Toolbar';
import type { TextBoxProps } from './types';
import { createEditor, triggerAt, type Editor, type LinkAt, type Trigger } from './view';

const same = (a: Set<Format>, b: Set<Format>) =>
  a.size === b.size && [...a].every((kind) => b.has(kind));

export function RichText(
  props: TextBoxProps & {
    box: HTMLElement;
    /** The text as it is now, also what was typed before this was here. */
    start: () => { value: string; caret: string | null };
    onReady: (editor: Editor) => void;
  },
) {
  const names = createNames(props, useEntities());
  const [active, setActive] = createSignal<Set<Format>>(new Set(), { equals: same });
  const [trigger, setTrigger] = createSignal<Trigger | null>(null);
  const [picked, setPicked] = createSignal(0);
  /** Open upward when the box sits low on the screen. */
  const [flip, setFlip] = createSignal(false);
  const [editing, setEditing] = createSignal<LinkAt | null>(null);
  const [shown, setShown] = createSignal<LinkAt | null>(null);
  const options = createMemo(() => names.options(trigger()));
  let editor: Editor | undefined;
  let card: HTMLDivElement | undefined;
  /** Escape shuts the menu for this sign until another one is typed. */
  let dismissed = -1;

  const pick = (option: Option) => {
    const at = trigger();
    if (at) editor?.insertChip(at, option.href, option.name);
    setTrigger(null);
  };
  const menuKey = (event: KeyboardEvent): boolean => {
    const list = options();
    if (event.key === 'Escape' && shown()) {
      setShown(null);
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    if (!trigger() || !list.length) return false;
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (by) setPicked((picked() + by + list.length) % list.length);
    else if (event.key === 'Enter' || event.key === 'Tab') pick(list[picked()] ?? list[0]!);
    else if (event.key === 'Escape') {
      dismissed = trigger()!.from;
      setTrigger(null);
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  /** A chip on the page follows a rename like every other name does. */
  type Chip = { kind: ReferenceKind; id: string; written: string; dom: HTMLElement };
  const [chips, setChips] = createSignal<Chip[]>([]);
  const drawChip = (kind: ReferenceKind, id: string, written: string, dom: HTMLElement) => {
    const chip = { kind, id, written, dom };
    setChips((all) => [...all, chip]);
    return () => setChips((all) => all.filter((one) => one !== chip));
  };
  createEffect(
    () =>
      chips().map((chip) => ({
        dom: chip.dom,
        name: names.nameNow(chip.kind, chip.id) ?? chip.written,
      })),
    (all) => {
      for (const { dom, name } of all) if (dom.textContent !== name) dom.textContent = name;
    },
  );

  onSettled(() => {
    const { box } = props;
    const { value, caret } = props.start();
    editor = createEditor({
      box,
      value,
      caret,
      known: names.isCard,
      sendOnEnter: () => Boolean(props.sendOnEnter),
      onChange: (markdown) => props.onInput(markdown),
      onSend: () => {
        props.onSend?.();
        queueMicrotask(() => box.isConnected && editor?.focus());
      },
      drawChip,
      menuKey,
      onLinkKey: () => setEditing(editor!.selectedLink()),
      onLinkClick: (element, link) => {
        setShown(link);
        requestAnimationFrame(() => {
          if (!card) return;
          card.showPopover?.();
          place(element, card);
        });
      },
      onUpdate: (state) => {
        if (!editor) return;
        setActive(editor.active());
        setShown(null);
        const next = box === document.activeElement ? triggerAt(state) : null;
        if (!next || next.from !== dismissed) dismissed = -1;
        const { bottom } = box.getBoundingClientRect();
        setFlip(bottom + 240 > window.innerHeight);
        setTrigger(next && dismissed < 0 ? next : null);
        setPicked(0);
      },
    });
    const away = () => {
      setTrigger(null);
      setShown(null);
    };
    box.addEventListener('blur', away);
    props.onReady(editor);
    return () => {
      box.removeEventListener('blur', away);
      editor?.destroy();
      editor = undefined;
    };
  });

  let list: HTMLDivElement | undefined;
  createEffect(picked, (at) => {
    list?.children[at]?.scrollIntoView?.({ block: 'nearest' });
  });

  return (
    <>
      <Toolbar
        active={active()}
        onFormat={(kind) => editor?.run(kind)}
        onLink={() => editor && setEditing(editor.selectedLink())}
      />
      <Show when={trigger() && options().length > 0}>
        <div
          ref={(element) => (list = element)}
          class={[
            'absolute left-0 z-40 max-h-44 w-64 overflow-y-auto rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-1 shadow-orb-2',
            flip() ? 'bottom-full mb-1' : 'top-full mt-1',
          ]}
        >
          <For each={options()}>
            {(option, index) => (
              <button
                type="button"
                tabindex={-1}
                class={[
                  'flex w-full items-center gap-orb-2 rounded-orb-sm px-orb-2 py-1.5 text-left text-orb-md pointer-coarse:min-h-11',
                  index() === picked() ? 'bg-orb-sel text-orb-text' : 'hover:bg-orb-bg-2',
                ]}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(option);
                }}
              >
                <span class="min-w-0 flex-1 truncate">{option.label}</span>
                <span class="max-w-[60%] shrink-0 truncate text-orb-xs text-orb-text-3">
                  {option.hint}
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={shown()}>
        {(link) => (
          <div
            ref={(element) => (card = element)}
            popover="manual"
            role="group"
            aria-label="Link"
            class={[
              POPUP,
              'flex max-w-[min(24rem,calc(100vw-1rem))] items-center gap-orb-1 p-orb-1',
            ]}
            onMouseDown={(event) => event.preventDefault()}
          >
            <span class="min-w-0 truncate px-orb-2 text-orb-sm text-orb-text-2">{link().href}</span>
            <Show when={isSafeAddress(link().href)}>
              <a
                href={link().href}
                target="_blank"
                rel="noopener noreferrer"
                class={buttonClass('ghost', 'sm')}
              >
                Open
              </a>
            </Show>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(link());
                setShown(null);
              }}
            >
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                editor?.removeLink(link());
                setShown(null);
              }}
            >
              Remove
            </Button>
          </div>
        )}
      </Show>
      <Show when={editing()}>
        {(link) => (
          <LinkDialog
            link={link()}
            onClose={() => setEditing(null)}
            onSave={(text, href) => {
              const at = link();
              setEditing(null);
              // The dialog hands the focus back first.
              queueMicrotask(() => editor?.setLink(at, text, href));
            }}
          />
        )}
      </Show>
    </>
  );
}
