// The text box itself: ProseMirror on the element SmartTextarea already shows,
// with Markdown going in and coming out.
import {
  baseKeymap,
  chainCommands,
  createParagraphNear,
  exitCode,
  liftEmptyBlock,
  newlineInCode,
  splitBlock,
} from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { undoInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list';
import {
  EditorState,
  Selection,
  TextSelection,
  type Command,
  type Transaction,
} from 'prosemirror-state';
import { EditorView, type NodeView } from 'prosemirror-view';

import { REFERENCE_KINDS, type ReferenceKind } from '../../lib/reference-kinds';
import { wholeAddress } from './address';
import { activeFormats, around, formatCommand, type Format } from './format';
import { parse, type Known } from './parse';
import { handlePaste } from './paste';
import { markdownRules } from './rules';
import { chipOf, marks as M, nodes as N, schema, writtenName } from './schema';
import { isEmpty, serialize } from './serialize';

/** Typing `@mi` or `#road`: what to offer, and where it was typed. */
export type Trigger = { kind: 'at' | 'hash'; query: string; from: number; to: number };
export type LinkAt = { from: number; to: number; href: string; text: string };

export type EditorOptions = {
  box: HTMLElement;
  value: string;
  /** The caret, counted from the end of the text typed so far. */
  caret?: string | null;
  known: Known;
  /** Enter sends. Shift+Enter is then the key for a new line. */
  sendOnEnter: () => boolean;
  onChange: (markdown: string) => void;
  onSend: () => void;
  /** Keep a chip's words current. Returns the way to stop. */
  drawChip: (kind: ReferenceKind, id: string, written: string, dom: HTMLElement) => () => void;
  /** After every change of the text or the caret. */
  onUpdate: (state: EditorState) => void;
  /** The menu of names takes the arrows, Enter and Escape while it shows. */
  menuKey: (event: KeyboardEvent) => boolean;
  onLinkKey: () => void;
  onLinkClick: (element: HTMLElement, link: LinkAt) => void;
};

const newLine: Command = (state, dispatch) => {
  if (!state.selection.$from.parent.inlineContent) return false;
  dispatch?.(state.tr.replaceSelectionWith(N.hard_break.create(), true).scrollIntoView());
  return true;
};

/** Enter on the empty last line of a code block leaves it. */
const leaveCode: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.type.spec.code) return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  if (!$from.parent.textContent.endsWith('\n')) return false;
  if (dispatch) {
    const tr = state.tr.delete($from.pos - 1, $from.pos);
    const after = tr.selection.$from.after();
    tr.insert(after, N.paragraph.create());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView());
  }
  return true;
};

/** The arrow keys get past code at the end of the text. */
const pastCode: Command = (state, dispatch, view) => {
  const { $head, empty } = state.selection;
  if (!empty || !$head.parent.type.spec.code || !view?.endOfTextblock('down')) return false;
  if ($head.after() !== state.doc.content.size) return false;
  return exitCode(state, dispatch);
};
const pastCodeMark: Command = (state, dispatch) => {
  const { $head, empty } = state.selection;
  if (!empty || $head.parentOffset !== $head.parent.content.size) return false;
  if (!M.code.isInSet(state.storedMarks ?? $head.marks())) return false;
  dispatch?.(state.tr.removeStoredMark(M.code));
  return true;
};

/** Backspace at the start of a line first takes its format away. */
const plainLine: Command = (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset > 0) return false;
  if ($from.parent.type === N.heading) return formatCommand('heading')(state, dispatch, view);
  if ($from.parent.type === N.code_block && !$from.parent.content.size)
    return formatCommand('code_block')(state, dispatch, view);
  if (around($from, N.list_item) && $from.index(-1) === 0)
    return liftListItem(N.list_item)(state, dispatch);
  if (around($from, N.blockquote)) return liftEmptyBlock(state, dispatch);
  return false;
};

const splitItem = splitListItem(N.list_item, { checked: null });
/** A new line where Enter alone sends: the next item, line of code or line. */
const nextLine = chainCommands(
  leaveCode,
  newlineInCode,
  (state, dispatch, view) =>
    around(state.selection.$from, N.list_item)
      ? chainCommands(splitItem, liftListItem(N.list_item))(state, dispatch, view)
      : false,
  (state, dispatch, view) =>
    state.selection.$from.parent.type === N.heading ? splitBlock(state, dispatch, view) : false,
  (state, dispatch, view) =>
    around(state.selection.$from, N.blockquote) && !state.selection.$from.parent.content.size
      ? liftEmptyBlock(state, dispatch, view)
      : false,
  newLine,
);
const nextParagraph = chainCommands(
  leaveCode,
  newlineInCode,
  splitItem,
  createParagraphNear,
  liftEmptyBlock,
  splitBlock,
);

export function triggerAt(state: EditorState): Trigger | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.inlineContent || $from.parent.type.spec.code) return null;
  if ($from.marks().some((mark) => mark.type.spec.code)) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
  // Everything since the sign, spaces included: "@mia mem" keeps searching. A
  // sign inside a word is an address, and "# " is a heading.
  const match = /(?:^|[^\w&/])([@#])((?:[^\s@#\ufffc][^@#\ufffc]*)?)$/.exec(before);
  if (!match) return null;
  return {
    kind: match[1] === '@' ? 'at' : 'hash',
    query: match[2]!,
    from: $from.pos - match[2]!.length - 1,
    to: $from.pos,
  };
}

/** The whole link around a place. */
export function linkAt(state: EditorState, pos: number): LinkAt | null {
  const $at = state.doc.resolve(pos);
  const mark =
    M.link.isInSet($at.nodeAfter?.marks ?? []) ?? M.link.isInSet($at.nodeBefore?.marks ?? []);
  if (!mark) return null;
  let found: LinkAt | null = null;
  let from = -1;
  let text = '';
  $at.parent.forEach((child, offset) => {
    const start = $at.start() + offset;
    if (mark.isInSet(child.marks)) {
      if (from < 0) [from, text] = [start, ''];
      text += child.isText ? child.text : child.textContent;
      if (from <= pos && start + child.nodeSize >= pos)
        found = { from, to: start + child.nodeSize, href: mark.attrs.href, text };
      else if (found && found.to === start) found = { ...found, to: start + child.nodeSize, text };
    } else from = -1;
  });
  return found;
}

export type Editor = ReturnType<typeof createEditor>;

export function createEditor(options: EditorOptions) {
  const { box } = options;
  let markdown = options.value;
  /** What the box was filled with: going back to it is no change. */
  let original: { doc: Node; value: string };
  const read = (value: string) => {
    const doc = parse(value, options.known);
    original = { doc, value };
    return doc;
  };

  const send: Command = () => {
    options.onSend();
    return true;
  };
  const plugins = [
    markdownRules(options.known),
    keymap({
      Enter: (state, dispatch, view) =>
        (options.sendOnEnter() ? send : nextParagraph)(state, dispatch, view),
      'Shift-Enter': (state, dispatch, view) =>
        (options.sendOnEnter() ? nextLine : chainCommands(newlineInCode, newLine))(
          state,
          dispatch,
          view,
        ),
      'Mod-Enter': send,
      Backspace: chainCommands(undoInputRule, plainLine),
      ArrowDown: pastCode,
      ArrowRight: pastCodeMark,
      Tab: sinkListItem(N.list_item),
      'Shift-Tab': liftListItem(N.list_item),
      'Mod-b': formatCommand('strong'),
      'Mod-i': formatCommand('em'),
      'Mod-e': formatCommand('code'),
      'Mod-Shift-x': formatCommand('strike'),
      'Mod-Shift-7': formatCommand('ordered_list'),
      'Mod-Shift-8': formatCommand('bullet_list'),
      'Mod-Shift-9': formatCommand('blockquote'),
      'Mod-Alt-c': formatCommand('code_block'),
      'Mod-k': () => {
        options.onLinkKey();
        return true;
      },
      'Mod-z': undo,
      'Shift-Mod-z': redo,
      'Mod-y': redo,
    }),
    keymap(baseKeymap),
    history(),
  ];
  const stateOf = (doc: Node, end = false) =>
    EditorState.create({
      doc,
      plugins,
      ...(end ? { selection: Selection.atEnd(doc) } : {}),
    });

  const chips = (node: Node): NodeView => {
    const dom = document.createElement('span');
    const { kind, id } = chipOf(node);
    dom.className = REFERENCE_KINDS[kind].chip;
    dom.setAttribute('data-ref', node.attrs.href);
    dom.contentEditable = 'false';
    dom.textContent = writtenName(node);
    const stop = options.drawChip(kind, id, writtenName(node), dom);
    return { dom, ignoreMutation: () => true, destroy: stop };
  };

  const focused = document.activeElement === box;
  const start = read(options.value);
  let state = stateOf(start, true);
  if (options.caret != null) {
    const at = Math.min(parse(options.caret).content.size, start.content.size);
    state = state.apply(
      state.tr.setSelection(Selection.near(start.resolve(Math.max(0, at - 1)), -1)),
    );
  }

  const view = new EditorView(
    { mount: box },
    {
      state,
      attributes: (current): Record<string, string> => {
        const { doc } = current;
        const blank = doc.childCount === 1 && doc.child(0).type === N.paragraph;
        return blank && !doc.child(0).childCount ? { class: 'no-text' } : {};
      },
      nodeViews: { reference: chips },
      dispatchTransaction(tr: Transaction) {
        const next = view.state.apply(tr);
        view.updateState(next);
        if (tr.docChanged) {
          const now = next.doc.eq(original.doc) ? original.value : serialize(next.doc);
          if (now !== markdown) {
            markdown = now;
            options.onChange(now);
          }
        }
        options.onUpdate(next);
      },
      handleKeyDown: (_view, event) => options.menuKey(event),
      handleDOMEvents: {
        // Escape is for what is around the box; the editor would swallow it.
        keydown: (_view, event) => event.key === 'Escape' && !options.menuKey(event),
        focus: () => {
          queueMicrotask(() => !view.isDestroyed && options.onUpdate(view.state));
          return false;
        },
      },
      handlePaste: (_view, event, _slice, ...rest: unknown[]) =>
        handlePaste(view, event, options.known, rest[0] === true),
      handleClick: (_view, pos, event) => {
        const element = (event.target as HTMLElement).closest('a');
        const link = element && linkAt(view.state, pos);
        if (!link || event.button) return false;
        if (event.metaKey || event.ctrlKey) {
          const address = wholeAddress(link.href);
          if (address) window.open(address, '_blank', 'noopener,noreferrer');
          return true;
        }
        options.onLinkClick(element, link);
        return false;
      },
    },
  );
  if (focused) view.focus();
  options.onUpdate(view.state);

  return {
    view,
    markdown: () => markdown,
    isEmpty: () => isEmpty(view.state.doc),
    /** The text comes from outside: a sent message leaves an empty box. */
    setValue(value: string) {
      if (value === markdown) return;
      markdown = value;
      view.updateState(stateOf(read(value), true));
      options.onUpdate(view.state);
    },
    run(kind: Format) {
      formatCommand(kind)(view.state, view.dispatch, view);
      view.focus();
    },
    active: () => activeFormats(view.state),
    /** What the link dialog starts with. */
    selectedLink(): LinkAt {
      const { from, to, empty } = view.state.selection;
      const link = linkAt(view.state, from);
      if (link && (empty || to <= link.to)) return link;
      return { from, to, href: '', text: view.state.doc.textBetween(from, to, ' ') };
    },
    setLink(at: LinkAt, text: string, href: string) {
      const link = M.link.create({ href });
      const { tr } = view.state;
      if (text === at.text && at.to > at.from) {
        tr.removeMark(at.from, at.to, M.link).addMark(at.from, at.to, link);
      } else {
        const marks = view.state.doc.resolve(at.from).marksAcross(view.state.doc.resolve(at.to));
        tr.replaceWith(
          at.from,
          at.to,
          schema.text(text, link.addToSet((marks ?? []).filter((mark) => mark.type !== M.link))),
        );
      }
      const end = tr.mapping.map(at.to);
      tr.setSelection(Selection.near(tr.doc.resolve(end), -1)).removeStoredMark(M.link);
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    removeLink(at: LinkAt) {
      view.dispatch(view.state.tr.removeMark(at.from, at.to, M.link));
      view.focus();
    },
    /** A picked name takes the place of what was typed to find it. */
    insertChip(trigger: Trigger, href: string, label: string) {
      const { tr } = view.state;
      tr.replaceWith(trigger.from, trigger.to, [
        N.reference.create({ href, label }),
        schema.text(' '),
      ]);
      view.dispatch(tr.scrollIntoView());
      view.focus();
    },
    focus: () => view.focus(),
    destroy: () => view.destroy(),
  };
}
