// Markdown typed by hand turns into the real thing: `**bold**`, `- `, `### `.
// Backspace right after takes that back.
import { InputRule, inputRules, wrappingInputRule } from 'prosemirror-inputrules';
import type { MarkType, NodeType } from 'prosemirror-model';
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state';

import { wholeAddress, onlyAddress } from './address';
import { partLines } from './format';
import type { Known } from './parse';
import { marks as M, nodes as N, schema } from './schema';

const OFF_IN_CODE = { inCodeMark: false };

/** `**words**`: the signs go, the words between them get the mark. */
function markRule(sign: string, before: string, type: MarkType): InputRule {
  const escaped = sign.replace(/[\\*`~_]/g, '\\$&');
  const inner = escaped.slice(-2);
  const pattern = new RegExp(
    `(?:^|${before})(${escaped}(?=[^\\s${inner}])[^${inner}]*?[^\\s${inner}]${escaped})$`,
  );
  return new InputRule(
    pattern,
    (state, match, start, end) => {
      const from = start + match[0].length - match[1]!.length;
      const size = sign.length;
      // The last character of the sign is only being typed.
      const words = { from: from + size, to: end - (size - 1) };
      if (!state.doc.resolve(from).parent.type.allowsMarkType(type)) return null;
      const tr = state.tr;
      tr.delete(words.to, end);
      tr.delete(from, words.from);
      tr.addMark(from, words.to - size, type.create());
      return tr.removeStoredMark(type);
    },
    OFF_IN_CODE,
  );
}

/** A sign at the start of a line, also after a line break. */
function lineRule(
  pattern: RegExp,
  apply: (tr: Transaction, state: EditorState, match: RegExpMatchArray) => Transaction | null,
): InputRule {
  return new InputRule(
    pattern,
    (state, match, start, end) => {
      const $start = state.doc.resolve(start);
      if ($start.parent.type !== N.paragraph) return null;
      const tr = state.tr;
      const broken = match[0].startsWith('\ufffc');
      if (broken && $start.nodeAfter?.type !== N.hard_break) return null;
      tr.delete(broken ? start + 1 : start, end);
      partLines(tr, false);
      return apply(tr, state, match);
    },
    OFF_IN_CODE,
  );
}

const wrap =
  (type: NodeType, attrs?: (match: RegExpMatchArray) => object) =>
  (tr: Transaction, _state: EditorState, match: RegExpMatchArray) => {
    const range = tr.selection.$from.blockRange();
    if (!range) return null;
    const wrappers =
      type === N.blockquote
        ? [{ type }]
        : [{ type, attrs: attrs?.(match) ?? null }, { type: N.list_item }];
    return tr.wrap(range, wrappers);
  };

/** A picture or a link written out: `![a plan](address)`, `[words](address)`. */
const written = new InputRule(
  /(!?)\[([^[\]\ufffc]*)\]\(([^()\s]+)\)$/,
  (state, match, start, end) => {
    const address = wholeAddress(match[3]!);
    if (!address) return null;
    if (match[1]) {
      return state.tr.replaceWith(start, end, N.image.create({ src: address, alt: match[2] }));
    }
    if (!match[2]) return null;
    const link = M.link.create({ href: address });
    return state.tr.replaceWith(start, end, schema.text(match[2], [link])).removeStoredMark(M.link);
  },
  OFF_IN_CODE,
);

/** An address becomes a link once a space follows it. */
const address = new InputRule(
  /(?:^|[\s(\ufffc])(https?:\/\/[^\s\ufffc]*[^\s.,;:!?)\ufffc])([.,;:!?)]*\s)$/i,
  (state, match, start, end) => {
    const href = onlyAddress(match[1]!);
    if (!href) return null;
    const from = start + match[0].indexOf(match[1]!);
    const to = from + match[1]!.length;
    if (state.doc.rangeHasMark(from, to, M.link)) return null;
    return state.tr.addMark(from, to, M.link.create({ href })).insertText(match[2]!, to, end);
  },
  OFF_IN_CODE,
);

const citation = (known: Known) =>
  new InputRule(
    /(?:^|[^/\w&])#(\d+)(\s)$/,
    (state, match, start, end) => {
      if (!known(Number(match[1]))) return null;
      const from = start + match[0].indexOf('#');
      return state.tr.replaceWith(from, end, [
        N.reference.create({ href: `cite:${match[1]}` }),
        schema.text(match[2]!),
      ]);
    },
    OFF_IN_CODE,
  );

const rule = lineRule(/(?:^|\ufffc)---$/, (tr) => {
  const at = tr.selection.$from.before();
  tr.insert(at, N.horizontal_rule.create());
  return tr;
});

export const markdownRules = (known: Known) =>
  inputRules({
    rules: [
      markRule('**', '[^*]', M.strong),
      markRule('__', '[^_\\w]', M.strong),
      markRule('*', '[^*\\w]', M.em),
      markRule('_', '[^_\\w]', M.em),
      markRule('~~', '[^~]', M.strike),
      markRule('`', '[^`]', M.code),
      lineRule(/(?:^|\ufffc)[-*+] $/, wrap(N.bullet_list)),
      lineRule(
        /(?:^|\ufffc)(\d{1,9})[.)] $/,
        wrap(N.ordered_list, (match) => ({ start: Number(match[1]) })),
      ),
      lineRule(/(?:^|\ufffc)> $/, wrap(N.blockquote)),
      lineRule(/(?:^|\ufffc)(#{1,6}) $/, (tr, _state, match) => {
        const { from } = tr.selection;
        return tr.setBlockType(from, from, N.heading, { level: match[1]!.length });
      }),
      lineRule(/(?:^|\ufffc)```$/, (tr) => {
        const { from, $from } = tr.selection;
        // The rest of the line stays, as code.
        const text = $from.parent.textContent;
        const start = $from.before();
        tr.replaceWith(
          start,
          $from.after(),
          N.code_block.create(null, text ? schema.text(text) : null),
        );
        return tr.setSelection(TextSelection.create(tr.doc, Math.min(from, start + 1)));
      }),
      rule,
      written,
      address,
      citation(known),
    ],
  });
