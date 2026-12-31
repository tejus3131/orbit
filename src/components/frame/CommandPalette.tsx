// The one door (journeys: Commands): recent places and what this screen can
// do, then one grouped list as you type. `↵` goes or does; `⌘↵` shows every
// card result; `Esc` leaves the screen untouched.
import { useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';

import { searchCards } from '../../lib/boards';
import {
  matchCards,
  paletteItems,
  parsePaletteQuery,
  type PaletteCard,
  type PaletteItem,
} from '../../lib/commands/palette';
import { allCommands } from '../../lib/commands/registry';
import { readDirectory, readSavedCards } from '../../lib/commands/saved';
import { commandName, track } from '../../lib/telemetry';
import { isMac, keyLabel } from '../../lib/commands/shortcuts';
import { loadPlaces, places } from '../../lib/nav/places';
import { parseCardNumberQuery } from '../../lib/search-query';
import { useOffline } from '../../lib/use-offline';
import type { WorkspaceDetail } from '../../lib/workspaces/types';
import { Icon } from '../ui/Icon';
import { useBoards } from './boards-context';

const SEARCH_DELAY_MS = 200;

export default function CommandPalette(props: {
  workspaceId: () => string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const boards = useBoards();
  const offline = useOffline();
  const [query, setQuery] = createSignal('');
  // The row is remembered by key, so late results never move the choice.
  const [picked, setPicked] = createSignal<string | null>(null);
  const [detail, setDetail] = createSignal<WorkspaceDetail | null>(null);
  const [saved, setSaved] = createSignal<PaletteCard[]>([]);
  const [server, setServer] = createSignal<{
    for: string;
    cards: PaletteCard[];
    failed: boolean;
  }>({ for: '', cards: [], failed: false });
  // Commands are read once per opening: the screen behind does not change.
  const commands = allCommands();
  void loadPlaces();
  let dialog: HTMLDialogElement | undefined;
  let list: HTMLDivElement | undefined;

  const liveBoards = createMemo(() => {
    const source = boards();
    return source ? source.allBoards().filter((board) => !source.engine.isTemp(board.id)) : [];
  });

  createEffect(
    () => props.workspaceId(),
    (workspace) => {
      if (workspace) void readDirectory(workspace, (next) => setDetail(next));
    },
  );
  createEffect(
    () => liveBoards().map((board) => ({ id: board.id, name: board.name })),
    (rows) => {
      void readSavedCards(rows).then((cards) => setSaved(cards));
    },
  );

  /** The words the server is asked about; prefixes other than `#12` stay local. */
  const asked = () => {
    const parsed = parsePaletteQuery(query());
    return parsed.only ? '' : parsed.text;
  };

  createEffect(
    () => ({ text: asked(), workspace: props.workspaceId(), off: offline() }),
    ({ text, workspace, off }) => {
      if (!text || !workspace || off) return;
      // A slow answer to older words must not land over newer ones.
      let stale = false;
      // Finished cards answer only when named by number; asking the server
      // for them otherwise would spend its cap on rows thrown away.
      const number = parseCardNumberQuery(text);
      const timer = setTimeout(() => {
        void searchCards(workspace, {
          query: text,
          resolved: number === null ? 'unresolved' : 'both',
        })
          .then((hits) => {
            if (stale) return;
            const cards = hits.filter((hit) => !hit.resolved_at || hit.number === number);
            setServer({ for: text, cards, failed: false });
          })
          .catch(() => {
            if (!stale) setServer({ for: text, cards: [], failed: true });
          });
      }, SEARCH_DELAY_MS);
      return () => {
        stale = true;
        clearTimeout(timer);
      };
    },
  );

  const answered = () => !offline() && server().for === asked() && !server().failed;

  const items = createMemo(() =>
    paletteItems(query(), {
      workspaceId: props.workspaceId(),
      commands,
      places: places(),
      boards: liveBoards(),
      detail: detail(),
      // Saved cards answer at once; the server's answer replaces them.
      cards: answered() ? server().cards : matchCards(saved(), asked()),
    }),
  );

  const at = createMemo(() => {
    const index = items().findIndex((item) => item.key === picked());
    return index < 0 ? 0 : index;
  });

  const groups = createMemo(() => {
    const byName = new Map<string, { item: PaletteItem; index: number }[]>();
    items().forEach((item, index) => {
      const rows = byName.get(item.group) ?? [];
      rows.push({ item, index });
      byName.set(item.group, rows);
    });
    return [...byName];
  });

  const nothing = () => query().trim() !== '' && items().every((item) => item.key === 'search.all');

  /** One quiet line, announced: how the card results stand, or that nothing
   *  matches. */
  const status = () => {
    const pending = !offline() && !!asked() && server().for !== asked();
    if (pending) return 'Searching cards…';
    const lines = [];
    if (offline()) lines.push('Offline: searching what is saved on this device.');
    else if (asked() && server().failed) lines.push('Couldn’t search cards. Showing saved ones.');
    if (nothing()) lines.push(`Nothing matches “${query().trim()}”. Try fewer or other words.`);
    return lines.join(' ');
  };

  const run = (item: PaletteItem | undefined) => {
    if (!item || item.disabled) return;
    props.onClose();
    // Only commands have names of ours; the rest are people's boards and cards.
    track('command_run', {
      command: item.run ? commandName(item.key) : 'open_result',
      how: 'palette',
    });
    if (item.href) navigate(item.href);
    else item.run?.();
  };

  const seeAll = () => {
    props.onClose();
    // The palette's own prefixes mean nothing to the search page.
    navigate(`/search?q=${encodeURIComponent(parsePaletteQuery(query()).text)}`);
  };

  const move = (by: number) => {
    const count = items().length;
    if (count === 0) return;
    const next = (at() + by + count) % count;
    setPicked(items()[next].key);
    dialog?.querySelector(`[data-index="${next}"]`)?.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <dialog
      ref={(element) => {
        dialog = element;
        queueMicrotask(() => {
          if (element.showModal) element.showModal();
          else element.setAttribute('open', '');
          element.querySelector('input')?.focus();
        });
      }}
      aria-label="Search or jump"
      class="mx-auto mt-[10vh] mb-auto max-h-[70vh] w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-orb-lg border border-orb-line bg-orb-surface-3 p-0 text-orb-text shadow-orb-3 open:flex max-[599px]:m-0 max-[599px]:h-dvh max-[599px]:max-h-dvh max-[599px]:w-full max-[599px]:max-w-full max-[599px]:rounded-none max-[599px]:border-0"
      onClose={() => props.onClose()}
      onClick={(event) => {
        if (event.target === dialog) props.onClose();
      }}
    >
      <div class="flex items-center gap-orb-2 border-b border-orb-line px-orb-4">
        <span class="text-orb-text-3">
          <Icon name="magnifying-glass" />
        </span>
        <input
          data-orb
          class="min-w-0 flex-1 bg-transparent py-orb-3 text-orb-lg outline-none"
          placeholder="Search or jump…"
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="go"
          role="combobox"
          aria-expanded="true"
          aria-controls="orb-palette-list"
          aria-activedescendant={items()[at()] ? `orb-option-${at()}` : undefined}
          value={query()}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setPicked(null);
            if (list) list.scrollTop = 0;
          }}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              move(1);
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              move(-1);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              if (event.metaKey || event.ctrlKey) seeAll();
              else run(items()[at()]);
            }
          }}
        />
        <button
          type="button"
          class="min-h-11 text-orb-md text-orb-text-2 min-[600px]:hidden"
          onClick={() => props.onClose()}
        >
          Cancel
        </button>
      </div>
      <p role="status" class="px-orb-4 pt-orb-2 text-orb-sm text-orb-text-3 empty:p-0">
        {status()}
      </p>
      <div
        ref={(element) => (list = element)}
        id="orb-palette-list"
        role="listbox"
        aria-label="Results"
        class="min-h-0 flex-1 overflow-y-auto p-orb-2"
      >
        <For each={groups()}>
          {([group, entries]) => (
            <div role="group" aria-label={group}>
              <p class="px-orb-2 pt-orb-2 pb-orb-1 text-orb-xs font-medium text-orb-text-3">
                {group}
              </p>
              <For each={entries}>
                {(entry) => (
                  <div
                    role="option"
                    id={`orb-option-${entry.index}`}
                    data-index={entry.index}
                    aria-selected={at() === entry.index ? 'true' : 'false'}
                    aria-disabled={entry.item.disabled ? 'true' : undefined}
                    class={[
                      'flex min-h-8 cursor-pointer items-center gap-orb-2 rounded-orb-sm px-orb-2 text-orb-md aria-disabled:opacity-50 pointer-coarse:min-h-11',
                      at() === entry.index && 'bg-orb-sel',
                    ]}
                    onPointerMove={() => setPicked(entry.item.key)}
                    onClick={() => run(entry.item)}
                  >
                    <Show when={entry.item.icon}>
                      {(icon) => (
                        <span class="text-orb-text-3">
                          <Icon name={icon()} />
                        </span>
                      )}
                    </Show>
                    <span class="truncate">{entry.item.title}</span>
                    <span class="min-w-0 flex-1 truncate text-orb-text-3">
                      {entry.item.disabled ?? entry.item.detail}
                    </span>
                    <Show when={entry.item.keys}>
                      {(keys) => (
                        <kbd class="text-orb-xs text-orb-text-3 pointer-coarse:hidden">
                          {keyLabel(keys(), isMac())}
                        </kbd>
                      )}
                    </Show>
                  </div>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
      <p
        aria-hidden="true"
        class="flex flex-wrap gap-x-orb-3 border-t border-orb-line px-orb-4 py-orb-2 text-orb-xs text-orb-text-3 pointer-coarse:hidden"
      >
        <span>↑↓ move</span>
        <span>↵ open</span>
        <span>{keyLabel('mod+↵', isMac())} all results</span>
        <span class="ml-auto">&gt; actions · @ people · # tags, #12 a card</span>
      </p>
    </dialog>
  );
}
