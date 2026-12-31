// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';

import { useEntities } from '../../lib/entity-store';
import { type CardView, type CrossCard } from '../../lib/boards';
import { renderMarkdown } from '../../lib/markdown';
import { createMarkdownContext } from '../../lib/markdown-context';
import { format, type Format } from '../../lib/markdown-format';
import { LABEL, decodeLabel, encodeLabel } from '../../lib/reference-label';

import { type Member, type TeamView } from '../../lib/workspaces';
import { MarkdownFrame } from './MarkdownFrame';

/**
 * The mention composer — Slack/Trello-style: a contenteditable box whose
 * @mentions, #citations, #tags, and cross-board references are REAL
 * chips (non-editable inline nodes). One Backspace removes a whole chip
 * (the browser treats it as a single unit), the raw markdown is never
 * visible while typing, and the serialized markdown travels in
 * props.value/onInput. Write and Preview come with every one of them
 * (MarkdownFrame).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERENCE = () =>
  new RegExp(
    String.raw`\[(${LABEL}+)\]\((team|tag|card|board|all):([0-9a-f-]{36}|everyone)\)`,
    'g',
  );
export function SmartTextarea(props: {
  value: string;
  onInput: (value: string) => void;
  members: Member[];
  /** Teams appear in the @ menu too (mentioning one notifies every member). */
  teams: TeamView[];
  cards: CardView[];
  /** The workspace's tag vocabulary (# in the box offers these too).
   *  With `workspaceId` the menu resolves the CURRENT vocabulary from
   *  the entity store (#136) — a rename on any surface re-sorts the
   *  suggestions in one frame; the prop slice is the fallback for the
   *  instant before the workspace snapshot lands (ui-data rule 4). */
  workspaceTags?: { id: string; name: string }[];
  workspaceId?: string;
  /** Every card the viewer can see across boards (# offers cross-board refs). */
  crossCards: CrossCard[];
  /** The workspace's boards — the # menu offers cross-board citations
   *  (chips serialize as [name](board:<uuid>) → board backlinks). */
  workspaceBoards?: { id: string; name: string }[];
  /** The board these cards live on — chips read "Board › Card", matching
   *  the rendered markdown instead of a bare #N. */
  boardName?: string;
  /** The board itself — the # menu offers a board-only reference. */
  board?: { id: string; name: string };
  placeholder?: string;
  rows?: number;
  class?: string;
  /** Enter posts (comments); descriptions keep Enter as newline. */
  sendOnEnter?: boolean;
  onSend?: () => void;
  /** Take the caret (at the end) when the box appears. */
  autofocus?: boolean;
}) {
  type Menu = { kind: 'at' | 'hash'; query: string; textNode: Text; offset: number };
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const [active, setActive] = createSignal(0);
  /** Open upward when the composer sits low on screen. */
  const [flip, setFlip] = createSignal(false);
  let root: HTMLDivElement | undefined;
  /** Escape latches the menu shut for this trigger until it's re-typed. */
  let dismissedStart = -1;
  // The # menu's tag vocabulary reads the store (ui-data rule 1): the
  // selector re-sorts on a rename, so the menu offers the CURRENT name
  // without a refetch or a detail re-snapshot (#136). A component
  // without a workspace keeps the prop slice (rule 4's fallback).
  const entities = useEntities();
  const workspaceTags = () =>
    props.workspaceId ? entities.tagsOfWorkspace(props.workspaceId) : (props.workspaceTags ?? []);

  // ── serialization: chips + text → markdown ─────────────────────────
  /** What the box holds, in order: the Markdown of each piece and its node. */
  const pieces = (): { node: Node; text: string }[] => {
    const out: { node: Node; text: string }[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        out.push({ node, text: node.textContent ?? '' });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const add = (text: string) => out.push({ node, text });
      const label = el.textContent ?? '';
      const mention = el.getAttribute('data-mention');
      const cite = el.getAttribute('data-cite');
      const tag = el.getAttribute('data-tag');
      const cross = el.getAttribute('data-cross');
      const board = el.getAttribute('data-board');
      // A last <br> only holds an empty line open; it is not a line of its own.
      if (el.tagName === 'BR') return void (el.nextSibling && add('\n'));
      if (mention) return void add(`[${encodeLabel(label.replace(/^@/, ''))}](${mention})`);
      if (cite !== null) return void add(`#${cite}`);
      if (tag) return void add(`[#${encodeLabel(label.replace(/^#/, ''))}](tag:${tag})`);
      if (cross) return void add(`[${encodeLabel(label)}](card:${cross})`);
      if (board) return void add(`[${encodeLabel(label.trim())}](board:${board})`);
      // Browsers put a line into a <div> of its own.
      if (el.tagName === 'DIV' && el.previousSibling) add('\n');
      for (const child of el.childNodes) walk(child);
    };
    for (const child of root?.childNodes ?? []) walk(child);
    return out;
  };
  const serialize = (): string =>
    root
      ? pieces()
          .map((piece) => piece.text)
          .join('')
      : props.value;

  const indexOf = (node: Node) => [...node.parentNode!.childNodes].indexOf(node as ChildNode);
  /** Where a place in the box is in the Markdown, and the other way round. */
  const toOffset = (container: Node, offset: number): number => {
    const place = document.createRange();
    place.setStart(container, offset);
    let at = 0;
    for (const { node, text } of pieces()) {
      if (node === container && node.nodeType === Node.TEXT_NODE) return at + offset;
      if (place.comparePoint(node.parentNode!, indexOf(node)) >= 0) return at;
      at += text.length;
    }
    return at;
  };
  const toPlace = (offset: number): [Node, number] => {
    let at = 0;
    for (const { node, text } of pieces()) {
      const past = at + text.length;
      if (node.nodeType === Node.TEXT_NODE) {
        if (offset <= past) return [node, offset - at];
      } else if (offset <= at) return [node.parentNode!, indexOf(node)];
      at = past;
    }
    return [root!, root!.childNodes.length];
  };
  const select = (start: number, end: number) => {
    const range = document.createRange();
    range.setStart(...toPlace(start));
    range.setEnd(...toPlace(end));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  };

  /** Type plain text over the selection, so that undo knows it. As HTML when
   *  it has several lines: `insertText` would put each into a <div>. */
  const insertPlain = (text: string) => {
    if (!text) document.execCommand('delete');
    else if (!text.includes('\n')) document.execCommand('insertText', false, text);
    else {
      const holder = document.createElement('span');
      holder.textContent = text;
      document.execCommand('insertHTML', false, holder.innerHTML);
    }
  };

  /** A formatting button. What it types is not a mention. */
  let formatting = false;
  const applyFormat = (kind: Format) => {
    if (!root) return;
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
    const inside =
      range && root.contains(range.startContainer) && root.contains(range.endContainer);
    const text = serialize();
    const start = inside ? toOffset(range.startContainer, range.startOffset) : text.length;
    const end = inside ? toOffset(range.endContainer, range.endOffset) : text.length;
    const done = format(text, start, end, kind);
    root.focus();
    formatting = true;
    // From the last to the first, so that the places before stay right.
    for (const edit of [...done.edits].reverse()) {
      if (edit.from === edit.to && !edit.text) continue;
      select(edit.from, edit.to);
      insertPlain(edit.text);
    }
    formatting = false;
    select(done.start, done.end);
    setMenu(null);
    props.onInput(serialize());
  };
  const context = createMarkdownContext(props);

  /** What a person or team is called now: a link keeps the name it was written
   *  with, and the sent message already shows the new one. */
  const nameNow = (id: string) =>
    props.members.find((member) => member.person_id === id)?.display_name ??
    props.teams.find((team) => team.id === id)?.name;

  // ── external value → chips (the parent clears or seeds the draft) ───
  const renderValue = (value: string) => {
    if (!root) return;
    root.textContent = '';
    const pattern = REFERENCE();
    let last = 0;
    let match: RegExpExecArray | null;
    const appendText = (text: string) => {
      if (!text) return;
      root.appendChild(document.createTextNode(text));
    };
    while ((match = pattern.exec(value)) !== null) {
      appendText(value.slice(last, match.index));
      const kind = match[2];
      const id = match[3];
      const name = (kind === 'team' && nameNow(id)) || decodeLabel(match[1]);
      const chip = document.createElement('span');
      chip.contentEditable = 'false';
      chip.className =
        kind === 'team' || kind === 'all'
          ? kind === 'all'
            ? 'orb-chip orb-chip-all'
            : 'orb-chip orb-chip-user'
          : kind === 'tag'
            ? 'orb-chip orb-chip-tag'
            : 'orb-chip orb-chip-card';
      if (kind === 'team' || kind === 'all') chip.setAttribute('data-mention', `${kind}:${id}`);
      else if (kind === 'tag') chip.setAttribute('data-tag', id);
      else if (kind === 'board') chip.setAttribute('data-board', id);
      else chip.setAttribute('data-cross', id);
      // Tag labels travel WITH their # (the serialized form is [#name]),
      // so only prefix when it's missing — otherwise a re-edit doubles
      // it into ##name. People and teams take @; cards and boards
      // render bare (the board chip names the board itself).
      chip.textContent = `${kind === 'tag' ? (name.startsWith('#') ? '' : '#') : kind === 'team' || kind === 'all' ? '@' : ''}${name}`;
      root.appendChild(chip);
      last = pattern.lastIndex;
    }
    appendText(value.slice(last));
  };

  // Sync when the parent's value changes from OUTSIDE (posting clears
  // the draft). While the composer holds the caret, the DOM is the truth.
  createEffect(
    () => props.value,
    (value) => {
      if (!root) return;
      // While typing, the DOM is the truth — except a parent CLEAR (the
      // value going empty), which always wins: the box must reset after
      // a send even though it still holds the caret.
      if (document.activeElement === root && value !== '') return;
      if (serialize() === value) return;
      renderValue(value ?? '');
    },
  );
  onSettled(() => {
    if (root && !root.textContent && props.value) renderValue(props.value);
    if (root && props.autofocus) {
      root.focus();
      window.getSelection()?.selectAllChildren(root);
      window.getSelection()?.collapseToEnd();
    }
  });

  // ── the @ / # menu ─────────────────────────────────────────────────
  type Option = { key: string; label: string; hint?: string; chip: HTMLElement };
  const makeChip = (
    className: string,
    attr: [string, string] | null,
    cite: string | null,
    label: string,
  ): HTMLElement => {
    const chip = document.createElement('span');
    chip.contentEditable = 'false';
    chip.className = className;
    if (attr) chip.setAttribute(attr[0], attr[1]);
    if (cite) chip.setAttribute('data-cite', cite);
    chip.textContent = label;
    return chip;
  };

  const options = (): Option[] => {
    const m = menu();
    if (!m) return [];
    if (m.kind === 'at') {
      const q = m.query.toLowerCase();
      const people = props.members
        .filter((member) => {
          const haystack = `${member.display_name ?? ''} ${member.email ?? ''}`.toLowerCase();
          return haystack.includes(q);
        })
        .slice(0, 6)
        .map((member) => {
          const label = member.display_name ?? member.email ?? 'member';
          return {
            key: member.person_id,
            label,
            hint: member.email ?? undefined,
            chip: makeChip(
              'orb-chip orb-chip-user',
              ['data-mention', `team:${member.person_id}`],
              null,
              `@${label}`,
            ),
          };
        });
      // @all — Slack's @channel: everyone who can see this board, at
      // direct-mention volume ('none' still silences it).
      const all =
        props.members.length > 0 && 'all'.includes(q)
          ? [
              {
                key: 'all:everyone',
                label: 'All',
                hint: `notifies everyone with access (${props.members.length})`,
                chip: makeChip(
                  'orb-chip orb-chip-all',
                  ['data-mention', 'all:everyone'],
                  null,
                  '@All',
                ),
              },
            ]
          : [];
      const teams = props.teams
        .filter((team) => !q || team.name.toLowerCase().includes(q))
        .slice(0, 3)
        .map((team) => {
          const label = team.name;
          return {
            key: `team:${team.id}`,
            label: `${label} · team`,
            hint: `notifies ${team.members.length} member${team.members.length === 1 ? '' : 's'}`,
            chip: makeChip(
              'orb-chip orb-chip-user',
              ['data-mention', `team:${team.id}`],
              null,
              `@${label}`,
            ),
          };
        });
      return [...all, ...people, ...teams];
    }
    const q = m.query.toLowerCase();
    const current = props.cards
      .filter((card) => card.number !== null)
      .filter(
        (card) => !q || String(card.number) === m.query || card.title.toLowerCase().includes(q),
      )
      .slice(0, 4)
      .map((card) => ({
        key: `c:${card.id}`,
        label: `#${card.number}`,
        hint: card.title,
        // The chip reads like the rendered citation ("Board › Card") —
        // not a bare #N that transforms on send.
        chip: makeChip(
          'orb-chip orb-chip-card',
          null,
          String(card.number),
          card.title ? `${props.boardName ?? 'Board'} › ${card.title}` : `#${card.number}`,
        ),
      }));
    const tags = workspaceTags()
      .filter((tag) => !q || tag.name.includes(q))
      .slice(0, 3)
      .map((tag) => ({
        key: `t:${tag.id}`,
        label: `#${tag.name}`,
        hint: 'tag — links to search',
        chip: makeChip('orb-chip orb-chip-tag', ['data-tag', tag.id], null, `#${tag.name}`),
      }));
    // The board itself — a board-only reference: the chip names the
    // board, the click routes to it. Offered when the query matches its
    // name (or nothing is typed yet).
    const board =
      props.board &&
      UUID_RE.test(props.board.id) &&
      (!q || props.board.name.toLowerCase().includes(q))
        ? [
            {
              key: `b:${props.board.id}`,
              label: `${props.board.name} · board`,
              hint: 'reference this board',
              chip: makeChip(
                'orb-chip orb-chip-card',
                ['data-board', props.board.id],
                null,
                props.board.name,
              ),
            },
          ]
        : [];
    const cross = props.crossCards
      .filter(
        (card) =>
          card.board_id !== props.cards[0]?.board_id &&
          (!q ||
            String(card.number) === m.query ||
            card.title.toLowerCase().includes(q) ||
            card.board_name.toLowerCase().includes(q)),
      )
      .slice(0, 5)
      .map((card) => ({
        key: `x:${card.id}`,
        label: `${card.board_name} #${card.number}`,
        hint: card.title,
        chip: makeChip(
          'orb-chip orb-chip-card',
          ['data-cross', card.id],
          null,
          card.title ? `${card.board_name} › ${card.title}` : `${card.board_name} #${card.number}`,
        ),
      }));
    // Other boards — cross-board citations. The chip serializes as
    // [name](board:<uuid>): the cited board gets a backlink message in
    // its own chat.
    const otherBoards = (props.workspaceBoards ?? [])
      .filter((boardItem) => boardItem.id !== props.board?.id)
      .filter((boardItem) => !q || boardItem.name.toLowerCase().includes(q))
      .slice(0, 3)
      .map((boardItem) => ({
        key: `bb:${boardItem.id}`,
        label: `${boardItem.name} · board`,
        hint: 'cite this board',
        chip: makeChip(
          'orb-chip orb-chip-card',
          ['data-board', boardItem.id],
          null,
          boardItem.name,
        ),
      }));
    return [...current, ...tags, ...board, ...cross, ...otherBoards];
  };

  /** The caret's text node + offset, when it sits in plain text. */
  const caretContext = (): { node: Text; offset: number } | null => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const anchor = selection.anchorNode;
    if (!anchor || anchor.nodeType !== Node.TEXT_NODE || !root?.contains(anchor)) return null;
    return { node: anchor as Text, offset: selection.anchorOffset ?? 0 };
  };

  const detect = () => {
    const caret = caretContext();
    if (!caret) {
      setMenu(null);
      return;
    }
    const before = caret.node.textContent?.slice(0, caret.offset) ?? '';
    const at = before.lastIndexOf('@');
    const hash = before.lastIndexOf('#');
    const start = Math.max(at, hash);
    if (start < 0) {
      setMenu(null);
      return;
    }
    // Slack-style: the query is EVERYTHING since the trigger — spaces
    // included ("@john sm…" keeps searching), and a new @/# ends it.
    const between = before.slice(start + 1);
    // So does a new line, and "# " is a heading.
    if (/[@#\n]|^\s/.test(between)) {
      setMenu(null);
      return;
    }
    if (start === dismissedStart && !between) {
      setMenu(null);
      return;
    }
    if (start !== dismissedStart) dismissedStart = -1;
    // Flip the menu up when the composer is low on the screen.
    if (root) {
      const rect = root.getBoundingClientRect();
      setFlip(rect.bottom + 240 > window.innerHeight);
    }
    setMenu({
      kind: at > hash ? 'at' : 'hash',
      query: between,
      textNode: caret.node,
      offset: start,
    });
    setActive(0);
  };

  /** Insert the picked chip at the caret, removing the typed @query. */
  const insertOption = (option: Option) => {
    const m = menu();
    if (!m || !root) return;
    const selection = window.getSelection();
    const caret = caretContext();
    // Remove the typed trigger + query (spaces included).
    if (caret && caret.node === m.textNode) {
      m.textNode.deleteData(m.offset, caret.offset - m.offset);
    } else if (m.textNode.isConnected) {
      m.textNode.deleteData(m.offset, m.textNode.length - m.offset);
    }
    const range = document.createRange();
    const anchor: Node = caret && root.contains(caret.node) ? caret.node : root;
    const pos = anchor.nodeType === Node.TEXT_NODE ? m.offset : anchor.childNodes.length;
    range.setStart(
      anchor,
      Math.min(
        pos,
        anchor.nodeType === Node.TEXT_NODE ? (anchor as Text).length : anchor.childNodes.length,
      ),
    );
    range.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(range);
    range.insertNode(option.chip);
    // A trailing space to type after; the caret lands behind it.
    const space = document.createTextNode(' ');
    option.chip.after(space);
    const after = document.createRange();
    after.setStart(space, 1);
    after.collapse(true);
    selection?.removeAllRanges();
    selection?.addRange(after);
    setMenu(null);
    root.focus();
    props.onInput(serialize());
  };

  const minHeight = () => `${(props.rows ?? 3) * 1.5}rem`;
  const send = () => {
    props.onSend?.();
    queueMicrotask(() => root?.focus());
  };

  return (
    <div class={`relative ${props.class ?? ''}`}>
      <MarkdownFrame
        html={() => renderMarkdown(props.value, context())}
        empty={!props.value.trim()}
        minHeight={minHeight()}
        onFormat={applyFormat}
        onWrite={() => root?.focus()}
      >
        <div
          ref={root}
          data-placeholder={props.placeholder ?? ''}
          contenteditable="true"
          role="textbox"
          class="orb-composer w-full whitespace-pre-wrap break-words max-h-60 overflow-y-auto bg-transparent px-3 py-2 text-sm leading-6 outline-none [overflow-wrap:anywhere]"
          style={{ 'min-height': minHeight() }}
          onInput={() => {
            if (formatting) return;
            props.onInput(serialize());
            detect();
          }}
          onKeyDown={(event) => {
            const list = options();
            if (menu() && list.length > 0) {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((active() + 1) % list.length);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((active() - 1 + list.length) % list.length);
              } else if (event.key === 'Enter' || event.key === 'Tab') {
                event.preventDefault();
                event.stopPropagation();
                insertOption(list[active()]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                dismissedStart = menu()?.offset ?? -1;
                setMenu(null);
              }
              return;
            }
            if (event.key === 'Escape') {
              if (menu()) event.stopPropagation();
              return;
            }
            const key = event.key.toLowerCase();
            if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === 'b' || key === 'i')) {
              event.preventDefault();
              applyFormat(key === 'b' ? 'bold' : 'italic');
              return;
            }
            if (event.key === 'Enter') {
              if (event.metaKey || event.ctrlKey) {
                event.preventDefault();
                send();
                return;
              }
              if (props.sendOnEnter && !event.shiftKey) {
                event.preventDefault();
                send();
                return;
              }
              // Otherwise a new line, as a character and not a <div>. An input
              // method uses Enter to accept a word.
              if (event.isComposing) return;
              event.preventDefault();
              document.execCommand('insertLineBreak');
            }
          }}
          onBlur={() => setMenu(null)}
          // Paste is plain text — chips only come from the menus.
          onPaste={(event) => {
            event.preventDefault();
            const text = event.clipboardData?.getData('text/plain') ?? '';
            if (!text) return;
            insertPlain(text.replaceAll('\r\n', '\n'));
            props.onInput(serialize());
          }}
          onFocus={() => detect()}
          onClick={() => detect()}
        />
      </MarkdownFrame>
      <Show when={menu() && options().length > 0}>
        <div
          class={`absolute left-0 z-40 max-h-44 w-64 overflow-y-auto rounded-orb-md border border-orb-line bg-orb-surface-2 p-1 shadow-orb-2 ${
            flip() ? 'bottom-full mb-1' : 'top-full mt-1'
          }`}
        >
          <For each={options()}>
            {(option, index) => (
              <button
                type="button"
                class={`flex w-full items-center gap-2 rounded-orb-sm px-2 py-1.5 text-left text-sm ${
                  index() === active() ? 'bg-orb-sel text-orb-text' : 'hover:bg-orb-bg-2'
                }`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  insertOption(option);
                }}
              >
                <span class="min-w-0 flex-1 truncate">{option.label}</span>
                <span class="shrink-0 truncate text-orb-xs text-orb-text-3">{option.hint}</span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
