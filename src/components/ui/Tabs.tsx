// Tabs: a grey selection with an accent bar, arrow keys between them, and no
// motion when switching.
import type { JSX } from '@solidjs/web';
import { For, Show, createUniqueId } from 'solid-js';

import { FOCUS } from './styles';

export type Tab = { id: string; label: string; count?: number };

export function Tabs(props: {
  label: string;
  tabs: readonly Tab[];
  value: string;
  onChange: (id: string) => void;
  children: JSX.Element;
  /** Take the parent's height; the panel then scrolls its own content. */
  fill?: boolean;
}) {
  const base = createUniqueId();
  const tabId = (id: string) => `${base}-tab-${id}`;
  const step = (event: KeyboardEvent, by: number) => {
    const at = props.tabs.findIndex((tab) => tab.id === props.value);
    const next = props.tabs[(at + by + props.tabs.length) % props.tabs.length];
    if (!next) return;
    event.preventDefault();
    props.onChange(next.id);
    document.getElementById(tabId(next.id))?.focus();
  };
  return (
    <div class={{ 'flex min-h-0 flex-1 flex-col': props.fill }}>
      <div
        role="tablist"
        aria-label={props.label}
        class={['flex gap-orb-1 border-b border-orb-line', { 'px-orb-3': props.fill }]}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') step(event, 1);
          if (event.key === 'ArrowLeft') step(event, -1);
        }}
      >
        <For each={props.tabs}>
          {(tab) => (
            <button
              type="button"
              role="tab"
              id={tabId(tab.id)}
              aria-selected={props.value === tab.id ? 'true' : 'false'}
              aria-controls={`${base}-panel`}
              tabindex={props.value === tab.id ? 0 : -1}
              onClick={() => props.onChange(tab.id)}
              class={[
                'inline-flex h-(--orb-control-md) items-center gap-orb-2 rounded-t-orb-sm border-b-2 px-orb-3 text-orb-md font-medium pointer-coarse:min-h-11',
                props.value === tab.id
                  ? 'border-orb-accent-strong bg-orb-sel text-orb-text'
                  : 'border-transparent text-orb-text-2 hover:bg-orb-bg-2',
                FOCUS,
              ]}
            >
              {tab.label}
              <Show when={tab.count !== undefined}>
                <span class="text-orb-xs tabular-nums text-orb-text-3">{tab.count}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <div
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={tabId(props.value)}
        tabindex={0}
        class={[
          'text-orb-md text-orb-text',
          props.fill ? 'flex min-h-0 flex-1 flex-col' : 'py-orb-3',
          FOCUS,
        ]}
      >
        {props.children}
      </div>
    </div>
  );
}
