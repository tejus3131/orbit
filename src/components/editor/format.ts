// What the toolbar and the keys do to the text.
import { toggleMark } from 'prosemirror-commands';
import type { Node, NodeType, ResolvedPos } from 'prosemirror-model';
import { liftListItem, wrapInList } from 'prosemirror-schema-list';
import {
  TextSelection,
  type Command,
  type EditorState,
  type Selection,
  type Transaction,
} from 'prosemirror-state';
import { canSplit, liftTarget } from 'prosemirror-transform';

import { marks as M, nodes as N } from './schema';

export type Format =
  | 'strong'
  | 'em'
  | 'strike'
  | 'code'
  | 'bullet_list'
  | 'ordered_list'
  | 'blockquote'
  | 'code_block'
  | 'heading';

export const isMark = (kind: Format): kind is 'strong' | 'em' | 'strike' | 'code' => kind in M;

/** The closest part of this kind around a place. */
export function around($at: ResolvedPos, ...types: NodeType[]) {
  for (let depth = $at.depth; depth > 0; depth--) {
    const node = $at.node(depth);
    if (types.includes(node.type)) return { node, depth, start: $at.before(depth) };
  }
  return null;
}

export const isList = (type: NodeType) => type === N.bullet_list || type === N.ordered_list;

/** What the text under the caret already is, for the pressed buttons. */
export function activeFormats(state: EditorState): Set<Format> {
  const { $from, from, to, empty } = state.selection;
  const out = new Set<Format>();
  for (const kind of ['strong', 'em', 'strike', 'code'] as const) {
    const type = M[kind];
    const on = empty
      ? type.isInSet(state.storedMarks ?? $from.marks())
      : state.doc.rangeHasMark(from, to, type);
    if (on) out.add(kind);
  }
  const list = around($from, N.bullet_list, N.ordered_list);
  if (list) out.add(list.node.type.name as Format);
  if (around($from, N.blockquote)) out.add('blockquote');
  if ($from.parent.type === N.code_block) out.add('code_block');
  if ($from.parent.type === N.heading) out.add('heading');
  return out;
}

/** Where a line of a paragraph begins and ends: at its breaks. */
function lineAround($at: ResolvedPos): { from: number; to: number } {
  const start = $at.start();
  let from = start;
  let to = $at.end();
  $at.parent.forEach((child, offset) => {
    if (child.type !== N.hard_break) return;
    const at = start + offset;
    if (at < $at.pos) from = at + 1;
    else if (at < to) to = at;
  });
  return { from, to };
}

/** Make the selected lines paragraphs of their own, so that a list or a
 *  heading takes them and not the lines around them. `each` also parts the
 *  selected lines from each other. */
export function partLines(tr: Transaction, each: boolean): Selection {
  const { $from, $to } = tr.selection;
  if (!$from.parent.inlineContent || !$to.parent.inlineContent) return tr.selection;
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) return tr.selection;
  const first = lineAround($from).from;
  const last = lineAround($to).to;
  const breaks: number[] = [];
  tr.doc.nodesBetween(
    Math.max(0, first - 1),
    Math.min(tr.doc.content.size, last + 1),
    (node, at) => {
      if (node.type !== N.hard_break) return;
      if (each || at === first - 1 || at === last) breaks.push(at);
    },
  );
  const selection = tr.selection;
  const mapped = tr.mapping.maps.length;
  for (const at of breaks.reverse()) {
    if (canSplit(tr.doc, at)) tr.delete(at, at + 1).split(at);
  }
  const map = tr.mapping.slice(mapped);
  // A caret right before a break stays on its line.
  const from = map.map(
    selection.from,
    selection.empty && !breaks.includes(selection.from) ? 1 : -1,
  );
  const to = map.map(selection.to, selection.empty && !breaks.includes(selection.to) ? 1 : -1);
  tr.setSelection(TextSelection.between(tr.doc.resolve(from), tr.doc.resolve(to)));
  return tr.selection;
}

/** Run a command on what `partLines` made, as one step for undo. */
function onLines(each: boolean, command: Command): Command {
  return (state, dispatch) => {
    if (!dispatch) return command(state);
    const tr = state.tr;
    partLines(tr, each);
    const parted = state.apply(tr);
    return command(parted, (next) => {
      for (const step of next.steps) tr.step(step);
      tr.setSelection(
        TextSelection.between(
          tr.doc.resolve(next.selection.from),
          tr.doc.resolve(next.selection.to),
        ),
      );
      dispatch(tr.scrollIntoView());
    });
  };
}

const plain: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  const tr = state.tr.setBlockType(from, to, N.paragraph);
  dispatch?.(tr);
  return tr.docChanged;
};

function toggleList(type: NodeType): Command {
  return (state, dispatch, view) => {
    const list = around(state.selection.$from, N.bullet_list, N.ordered_list);
    if (list?.node.type === type) return liftListItem(N.list_item)(state, dispatch, view);
    if (list) {
      dispatch?.(state.tr.setNodeMarkup(list.start, type, { tight: list.node.attrs.tight }));
      return true;
    }
    return onLines(true, (parted, go) => {
      const tr = parted.tr;
      const { from, to } = parted.selection;
      // A heading or code becomes words first.
      tr.setBlockType(from, to, N.paragraph);
      const words = parted.apply(tr);
      return wrapInList(type)(words, (next) => {
        for (const step of next.steps) tr.step(step);
        go?.(tr.setSelection(TextSelection.create(tr.doc, next.selection.from, next.selection.to)));
      });
    })(state, dispatch, view);
  };
}

const toggleQuote: Command = (state, dispatch, view) => {
  const quote = around(state.selection.$from, N.blockquote);
  if (quote) {
    const { $from, $to } = state.selection;
    const range = $from.blockRange($to, (node: Node) => node.type === N.blockquote);
    const target = range && liftTarget(range);
    if (!range || target === null) return false;
    dispatch?.(state.tr.lift(range, target).scrollIntoView());
    return true;
  }
  return onLines(false, (parted, go) => {
    const range = parted.selection.$from.blockRange(parted.selection.$to);
    if (!range) return false;
    go?.(parted.tr.wrap(range, [{ type: N.blockquote }]));
    return true;
  })(state, dispatch, view);
};

/** The selected lines as one block of code, and back. */
const toggleCodeBlock: Command = (state, dispatch, view) => {
  const { $from } = state.selection;
  if ($from.parent.type.spec.code) return plain(state, dispatch, view);
  return onLines(false, (parted, go) => {
    const { from, to, $from: $start, $to: $end } = parted.selection;
    const range = $start.blockRange($end);
    if (!range) return false;
    const text = parted.doc.textBetween(range.start, range.end, '\n');
    const tr = parted.tr;
    const code = N.code_block.create(null, text ? parted.schema.text(text) : null);
    if (!range.parent.canReplaceWith(range.startIndex, range.endIndex, N.code_block)) return false;
    tr.replaceWith(range.start, range.end, code);
    const last = range.start + 1 + text.length;
    const one = $start.sameParent($end);
    tr.setSelection(
      TextSelection.create(
        tr.doc,
        one ? Math.min(from, last) : range.start + 1,
        one ? Math.min(to, last) : last,
      ),
    );
    go?.(tr);
    return true;
  })(state, dispatch, view);
};

const toggleHeading: Command = (state, dispatch, view) => {
  if (state.selection.$from.parent.type === N.heading) return plain(state, dispatch, view);
  return onLines(true, (parted, go) => {
    const { from, to } = parted.selection;
    const tr = parted.tr.setBlockType(from, to, N.heading, { level: 3 });
    go?.(tr);
    return tr.docChanged;
  })(state, dispatch, view);
};

/** "Select all" selects the page and not the words on it. */
const onWords =
  (command: Command): Command =>
  (state, dispatch, view) => {
    const { $from, $to } = state.selection;
    if ($from.parent.inlineContent && $to.parent.inlineContent) {
      return command(state, dispatch, view);
    }
    const words = TextSelection.between($from, $to);
    return command(state.apply(state.tr.setSelection(words)), dispatch, view);
  };

/** Using a format on what already has it takes it away. */
export const formatCommand = (kind: Format): Command => onWords(commandFor(kind));

function commandFor(kind: Format): Command {
  if (isMark(kind)) return toggleMark(M[kind], null, { removeWhenPresent: false });
  if (kind === 'blockquote') return toggleQuote;
  if (kind === 'code_block') return toggleCodeBlock;
  if (kind === 'heading') return toggleHeading;
  return toggleList(N[kind]);
}
