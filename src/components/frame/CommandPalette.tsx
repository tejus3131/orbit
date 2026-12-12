// The one door (journeys: Commands): recent places and what this screen can
// do, then one grouped list as you type. `↵` goes or does; `⌘↵` shows every
// card result; `Esc` leaves the screen untouched.
import { useNavigate } from '@solidjs/router';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';

import { searchCards, type SearchHit } from '../../lib/boards';
import { allCommands, matching, type Command } from '../../lib/commands/registry';
import { isMac, keyLabel } from '../../lib/commands/shortcuts';
import { boardPath } from '../../lib/nav/addresses';
import { loadPlaces, places } from '../../lib/nav/places';
import { useOffline } from '../../lib/use-offline';
import { EmptyState } from '../ui/States';
import { useBoards } from './boards-context';

type Item = {
  key: string;
  group: string;
  title: string;
  detail?: string;
  keys?: string;
  disabled?: string;
  run: () => void;
};

const SEARCH_DELAY_MS = 200;
const PER_GROUP = 6;

export default function CommandPalette(props: {
  workspaceId: () => string | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const boards = useBoards();
  const offline = useOffline();
  const [query, setQuery] = createSignal('');
  const [at, setAt] = createSignal(0);
  const [cards, setCards] = createSignal<{ for: string; hits: SearchHit[] }>({
    for: '',
    hits: [],
  });
  // Commands are read once per opening: the screen behind does not change.
  const commands = allCommands();
  void loadPlaces();
  let dialog: HTMLDialogElement | undefined;

  const go = (href: string) => () => navigate(href);
  const fromCommand = (command: Command): Item => ({
    key: command.id,
    group: command.group,
    title: command.title,
    keys: command.keys,
    disabled: command.disabled,
    run: command.run,
  });

  createEffect(
    () => ({ text: query().trim(), workspace: props.workspaceId(), off: offline() }),
    ({ text, workspace, off }) => {
      if (!text || !workspace || off) return;
      const timer = setTimeout(() => {
        void searchCards(workspace, { query: text })
          .then((hits) => setCards({ for: text, hits: hits.slice(0, PER_GROUP) }))
          .catch(() => setCards({ for: text, hits: [] }));
      }, SEARCH_DELAY_MS);
      return () => clearTimeout(timer);
    },
  );

  const items = createMemo((): Item[] => {
    const text = query().trim();
    if (!text) {
      const recent = places()
        .slice(0, 5)
        .map((place) => ({
          key: place.href,
          group: 'Recent',
          title: place.title,
          detail: place.context,
          run: go(place.href),
        }));
      return [
        ...recent,
        ...commands.filter((command) => command.group !== 'Go to').map(fromCommand),
        ...commands.filter((command) => command.group === 'Go to').map(fromCommand),
      ];
    }
    const found =
      cards().for === text
        ? cards().hits.map((hit) => ({
            key: hit.id,
            group: 'Cards',
            title: `${hit.number ? `#${hit.number} ` : ''}${hit.title}`,
            detail: hit.board_name,
            run: go(`${boardPath(hit.board_id)}?card=${hit.id}`),
          }))
        : [];
    const words = text.toLowerCase().split(/\s+/);
    const named = (boards()?.allBoards() ?? [])
      .filter(
        (board) =>
          !boards()!.engine.isTemp(board.id) &&
          words.every((word) => board.name.toLowerCase().includes(word)),
      )
      .slice(0, PER_GROUP)
      .map((board) => ({
        key: board.id,
        group: 'Boards',
        title: board.name,
        run: go(boardPath(board.id)),
      }));
    const matched = matching(commands, text).map(fromCommand);
    // A card asked for by number comes first.
    return text.startsWith('#')
      ? [...found, ...named, ...matched]
      : [...matched, ...named, ...found];
  });

  const groups = createMemo(() => {
    const byName = new Map<string, { item: Item; index: number }[]>();
    items().forEach((item, index) => {
      const list = byName.get(item.group) ?? [];
      list.push({ item, index });
      byName.set(item.group, list);
    });
    return [...byName];
  });

  const run = (item: Item | undefined) => {
    if (!item || item.disabled) return;
    props.onClose();
    item.run();
  };

  const seeAll = () => {
    props.onClose();
    navigate(`/search?q=${encodeURIComponent(query().trim())}`);
  };

  const move = (by: number) => {
    const count = items().length;
    if (count === 0) return;
    const next = (at() + by + count) % count;
    setAt(next);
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
      class="mx-auto mt-[10vh] mb-auto max-h-[70vh] w-[min(560px,calc(100vw-32px))] flex-col overflow-hidden rounded-orb-lg border border-orb-line bg-orb-surface-3 p-0 text-orb-text shadow-orb-3 open:flex"
      onClose={() => props.onClose()}
      onClick={(event) => {
        if (event.target === dialog) props.onClose();
      }}
    >
      <input
        data-orb
        class="w-full border-b border-orb-line bg-transparent px-orb-4 py-orb-3 text-orb-lg outline-none"
        placeholder="Search or jump…"
        role="combobox"
        aria-expanded="true"
        aria-controls="orb-palette-list"
        aria-activedescendant={items()[at()] ? `orb-option-${at()}` : undefined}
        value={query()}
        onInput={(event) => {
          setQuery(event.currentTarget.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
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
      <div id="orb-palette-list" role="listbox" class="min-h-0 flex-1 overflow-y-auto p-orb-2">
        <Show
          when={items().length > 0}
          fallback={
            <EmptyState
              icon="magnifying-glass"
              title="Nothing matches"
              body={offline() ? 'Card search needs a connection.' : 'Try fewer or other words.'}
            />
          }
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
                        'flex min-h-8 cursor-pointer items-center gap-orb-2 rounded-orb-sm px-orb-2 text-orb-md aria-disabled:opacity-50',
                        at() === entry.index && 'bg-orb-sel',
                      ]}
                      onPointerMove={() => setAt(entry.index)}
                      onClick={() => run(entry.item)}
                    >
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
        </Show>
      </div>
    </dialog>
  );
}
