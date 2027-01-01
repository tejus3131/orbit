// What a paste becomes: formatted text from pages and other apps, Markdown as
// what it describes, an address as a link, and anything else as it is.
import { Fragment, Slice, type Node } from 'prosemirror-model';
import { Selection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

import { referenceForUrl } from '../../lib/orbit-links';
import { onlyAddress } from './address';
import { parse, type Known } from './parse';
import { marks as M, nodes as N, schema } from './schema';

/** Formatting worth taking over. A code editor's colours are not. */
const RICH =
  /<(?:strong|b|em|i|a|ul|ol|h[1-6]|blockquote|pre|code|table|del|s)[\s>]|data-pm-slice|data-(?:user|team|tag|card|board)-id/i;

/** Text that means more than its letters: a list, bold words, a mention. HTML
 *  and indented lines are left as text, since they are code more often. */
function isMarkdown(doc: Node, text: string): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.type === N.code_block) found ||= /^ {0,3}(`{3}|~{3})/m.test(text);
    else if (node.type === N.source_block) found ||= /^\s*\|?.*\|.*\n\s*\|?\s*:?-+/m.test(text);
    else if (node.isBlock && node.type !== N.paragraph && node.type !== N.list_item) found = true;
    else if (node.type === N.reference || node.type === N.image) found = true;
    else if (
      node.marks.some((mark) =>
        mark.type === M.link ? node.text !== mark.attrs.href : mark.type !== M.source,
      )
    )
      found = true;
    return !found;
  });
  return found;
}

/** Lines as lines, an empty one between paragraphs. */
export function plainText(text: string): Fragment {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '')
    .split(/\n{2,}/);
  return Fragment.from(
    paragraphs.map((paragraph) =>
      N.paragraph.create(
        null,
        paragraph
          .split('\n')
          .flatMap((line, at) => [
            ...(at ? [N.hard_break.create()] : []),
            ...(line ? [schema.text(line)] : []),
          ]),
      ),
    ),
  );
}

/** Put blocks where the caret is; words join the line they land in. */
export function insertBlocks(tr: Transaction, content: Fragment): Transaction {
  const openStart = content.firstChild?.type === N.paragraph ? 1 : 0;
  const openEnd = content.lastChild?.type === N.paragraph ? 1 : 0;
  const { from, to } = tr.selection;
  const one = content.childCount === 1 && openStart;
  // Inside a list or quote the words take the place of an empty line.
  tr.replaceRange(from, to, new Slice(content, openStart, one ? 1 : openEnd));
  // An empty line is replaced whole, which would leave the caret before it.
  let end = -1;
  tr.mapping.maps.at(-1)?.forEach((_from, _to, _start, stop) => (end = Math.max(end, stop)));
  if (end >= 0) tr.setSelection(Selection.near(tr.doc.resolve(end), -1));
  return tr;
}

export function pasteText(view: EditorView, text: string, known: Known): void {
  const doc = parse(text, known);
  const content = isMarkdown(doc, text) ? doc.content : plainText(text);
  view.dispatch(insertBlocks(view.state.tr, content).scrollIntoView().setMeta('paste', true));
}

/** The address goes in at once, and turns into the chip of what it points to
 *  when the answer comes, if it is still there by then. */
export function pasteAddress(view: EditorView, href: string, lookUp = referenceForUrl): void {
  const { from, to, empty, $from, $to } = view.state.selection;
  const link = M.link.create({ href });
  if (!empty && $from.sameParent($to)) {
    view.dispatch(view.state.tr.addMark(from, to, link).setMeta('paste', true));
    return;
  }
  view.dispatch(
    view.state.tr
      .replaceSelectionWith(schema.text(href, [link]), false)
      .scrollIntoView()
      .setMeta('paste', true),
  );
  void lookUp(href)
    .catch(() => null)
    .then((found) => {
      if (!found || view.isDestroyed) return;
      let at = -1;
      view.state.doc.descendants((node, pos) => {
        if (at < 0 && node.text === href && link.isInSet(node.marks)) at = pos;
        return at < 0;
      });
      if (at < 0) return;
      const stays = found.kind === 'conversation' || found.kind === 'workspace';
      const chip = N.reference.create({
        href: stays ? href : `${found.kind}:${found.id}`,
        label: found.label,
      });
      view.dispatch(view.state.tr.replaceWith(at, at + href.length, chip));
    });
}

/** `asIs` is a paste with Shift: letters only. */
export function handlePaste(
  view: EditorView,
  event: ClipboardEvent,
  known: Known,
  asIs = false,
): boolean {
  const data = event.clipboardData;
  const text = data?.getData('text/plain') ?? '';
  // In code everything is letters, and the editor does that by itself.
  if (!text || view.state.selection.$from.parent.type.spec.code) return false;
  if (asIs) {
    view.dispatch(insertBlocks(view.state.tr, plainText(text)).scrollIntoView());
    return true;
  }
  const href = onlyAddress(text);
  if (href) {
    pasteAddress(view, href);
    return true;
  }
  if (RICH.test(data?.getData('text/html') ?? '')) return false;
  pasteText(view, text, known);
  return true;
}
