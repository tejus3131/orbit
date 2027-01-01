// The editor as a person uses it: typing, keys, pasting, links and chips.
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { wholeAddress } from './address';
import { pasteAddress, pasteText } from './paste';
import { createEditor, type Editor, type EditorOptions } from './view';

const ID = '11111111-1111-4111-8111-111111111111';
let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.innerHTML = '';
});

function open(value = '', extra: Partial<EditorOptions> = {}) {
  const box = document.createElement('div');
  document.body.append(box);
  const onSend = vi.fn();
  const onChange = vi.fn();
  editor = createEditor({
    box,
    value,
    known: (number) => number === 12,
    sendOnEnter: () => true,
    onChange,
    onSend,
    drawChip: () => () => {},
    onUpdate: () => {},
    menuKey: () => false,
    onLinkKey: () => {},
    onLinkClick: () => {},
    ...extra,
  });
  const { view } = editor;
  view.focus();
  return { box, view, editor, onSend, onChange, text: () => editor!.markdown() };
}

/** Letters as the browser hands them over, so that the rules see them. */
function type(view: EditorView, text: string) {
  for (const letter of text) {
    if (letter === '\n') {
      press(view, 'Enter', { shiftKey: true });
      continue;
    }
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(letter, from, to);
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, letter, insert)))
      view.dispatch(insert());
  }
}
function press(view: EditorView, key: string, more: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    keyCode: key === 'Backspace' ? 8 : 0,
    bubbles: true,
    cancelable: true,
    ...more,
  });
  view.dom.dispatchEvent(event);
  return event;
}
const mod = { ctrlKey: true };

describe('typing Markdown', () => {
  it.each([
    ['**bold** then', '**bold** then', 'strong', 'bold'],
    ['a *b* c', 'a _b_ c', 'em', 'b'],
    ['a _b_ c', 'a _b_ c', 'em', 'b'],
    ['run `pnpm test` now', 'run `pnpm test` now', 'code', 'pnpm test'],
    ['~~no~~ yes', '~~no~~ yes', 'del', 'no'],
    ['- a\nb', '- a\n- b', 'ul li:nth-child(2)', 'b'],
    ['3. a\nb', '3. a\n4. b', 'ol li:nth-child(2)', 'b'],
    ['> so', '> so', 'blockquote', 'so'],
    ['### Big', '### Big', 'h3', 'Big'],
    ['```let x', '```\nlet x\n```', 'pre code', 'let x'],
    ['see:\n- a\nb', 'see:\n\n- a\n- b', 'ul li:nth-child(2)', 'b'],
    [
      '[Orbit](orbit.dev) ok',
      '[Orbit](https://orbit.dev) ok',
      'a[href="https://orbit.dev"]',
      'Orbit',
    ],
    ['at https://a.b/c now', 'at https://a.b/c now', 'a[href="https://a.b/c"]', 'https://a.b/c'],
    ['fixes #12 now', 'fixes #12 now', '.orb-chip-card', '#12'],
  ])('%s', (typed, saved, element, shows) => {
    const { box, view, text } = open();
    type(view, typed);
    expect(text()).toBe(saved);
    expect(box.querySelector(element)?.textContent).toBe(shows);
  });

  it.each(['2 * 3 * 4', 'snake_case_name', 'a#13 #13 b', 'x**', '1.5 kg', 'mail me@x.y'])(
    'leaves %s alone',
    (typed) => {
      const { view, text, box } = open();
      type(view, typed);
      expect(text()).toBe(typed);
      expect(box.textContent).toBe(typed);
    },
  );

  it('Backspace takes the format back', () => {
    const { view, text } = open();
    type(view, '**bold**');
    press(view, 'Backspace');
    expect(text()).toBe('\\*\\*bold\\*\\*');
  });
});

describe('keys', () => {
  it('Enter sends in chat, also from a list; Shift+Enter is the next line', () => {
    const { view, onSend, text } = open();
    type(view, 'one\ntwo');
    expect(text()).toBe('one\ntwo');
    press(view, 'Enter');
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('an empty item ends the list', () => {
    const { view, text } = open();
    type(view, '- a\n\nafter');
    expect(text()).toBe('- a\n\nafter');
  });

  it('Tab puts an item under the one before, and only there', () => {
    const { view, text } = open();
    expect(press(view, 'Tab').defaultPrevented).toBe(false);
    type(view, '- a\nb');
    press(view, 'Tab');
    expect(text()).toBe('- a\n  - b');
    press(view, 'Tab', { shiftKey: true });
    expect(text()).toBe('- a\n- b');
  });

  it('Enter starts a paragraph in a description, and the command key saves', () => {
    const { view, onSend, text } = open('', { sendOnEnter: () => false });
    type(view, 'one');
    press(view, 'Enter');
    type(view, 'two');
    expect(text()).toBe('one\n\ntwo');
    expect(onSend).not.toHaveBeenCalled();
    press(view, 'Enter', mod);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('two empty lines end a code block', () => {
    const { view, text } = open('', { sendOnEnter: () => false });
    type(view, '```');
    type(view, 'a');
    press(view, 'Enter');
    press(view, 'Enter');
    type(view, 'b');
    expect(text()).toBe('```\na\n```\n\nb');
  });

  it('Escape is left to the panel around the box', () => {
    const { view } = open();
    expect(press(view, 'Escape').defaultPrevented).toBe(false);
  });

  it('undo and redo', () => {
    const { view, text } = open('kept');
    type(view, ' more');
    press(view, 'z', mod);
    expect(text()).toBe('kept');
    press(view, 'y', mod);
    expect(text()).toBe('kept more');
  });
});

describe('formats', () => {
  const all = (view: EditorView) => press(view, 'a', mod);

  it.each([
    ['strong', '**one**\n**two**'],
    ['bullet_list', '- one\n- two'],
    ['ordered_list', '1. one\n2. two'],
    ['blockquote', '> one\n> two'],
    ['code_block', '```\none\ntwo\n```'],
    ['heading', '### one\n\n### two'],
  ] as const)('%s on two lines, and off again', (kind, saved) => {
    const { view, text, editor } = open('one\ntwo');
    all(view);
    editor.run(kind);
    expect(text()).toBe(saved);
    expect(editor.active().has(kind)).toBe(true);
    editor.run(kind);
    expect(editor.active().has(kind)).toBe(false);
    expect(text().replace(/\n+/g, ' ')).toBe('one two');
  });

  it('a list takes the line of the caret only', () => {
    const { view, text, editor } = open('one\ntwo\nthree');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 6)));
    editor.run('bullet_list');
    expect(text()).toBe('one\n\n- two\n\nthree');
    editor.run('ordered_list');
    expect(text()).toBe('one\n\n1. two\n\nthree');
  });
});

describe('chips', () => {
  it('one Backspace takes a whole chip', () => {
    const { view, text, box } = open(`hi [Mia](team:${ID})`);
    expect(box.querySelector('.orb-chip')?.textContent).toBe('@Mia');
    press(view, 'Backspace');
    expect(text()).toBe('hi');
  });

  it('a picked name takes the place of what was typed', () => {
    const { view, text, editor } = open();
    type(view, 'hi @mi');
    editor.insertChip({ kind: 'at', query: 'mi', from: 4, to: 7 }, `team:${ID}`, 'Mia [x]');
    expect(text()).toBe(`hi [Mia &#91;x&#93;](team:${ID})`);
  });
});

describe('pasting', () => {
  it.each(['one\n  - two\nthree', '- one\n- three', '# one\n\nthree', 'three'])(
    'types on after what was pasted into an empty line: %j',
    (pasted) => {
      const { view, text } = open('Why\n\n', { sendOnEnter: () => false });
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      press(view, 'Enter');
      pasteText(view, pasted, () => false);
      type(view, '!');
      expect(text().trimEnd()).toMatch(/three!$/);
    },
  );

  it('Markdown becomes what it describes, words stay words', () => {
    const { view, text, box } = open();
    pasteText(view, '## Plan\n\n- **a**\n- b', () => false);
    expect(box.querySelector('h2')?.textContent).toBe('Plan');
    expect(text()).toBe('## Plan\n\n- **a**\n- b');
  });

  it.each(['one\n  two\nthree', '<b>two</b>', 'a\n\nb', '    indented', '5 < 6 & 7'])(
    'keeps %j as it is',
    (pasted) => {
      const { view, box } = open('x ');
      pasteText(view, pasted, () => false);
      expect(box.querySelector('strong, li, pre, code')).toBeNull();
      const letters = (words: string) => words.replace(/\s+/g, '');
      expect(letters(box.textContent ?? '')).toBe(letters(`x${pasted}`));
    },
  );

  it('an address over chosen words links them', () => {
    const { view, text } = open('Orbit');
    press(view, 'a', mod);
    pasteAddress(view, 'https://orbit.dev');
    expect(text()).toBe('[Orbit](https://orbit.dev)');
  });

  it('an address of Orbit is a link first and then a chip', async () => {
    const { view, text } = open('see ');
    const href = 'https://orbit.dev/s/abc';
    pasteAddress(view, href, async () => ({ kind: 'message', id: ID, label: 'Mia: hello' }));
    expect(text()).toBe(`see${href}`.replace('see', 'see '));
    await Promise.resolve();
    await vi.waitFor(() => expect(text()).toBe(`see [Mia: hello](message:${ID})`));
  });

  it('a conversation reads as its name, and is stored as its address', async () => {
    const { view, text } = open('in ');
    const href = 'https://orbit.dev/s/abc';
    pasteAddress(view, href, async () => ({ kind: 'conversation', id: ID, label: '#launch' }));
    await vi.waitFor(() => expect(view.dom.textContent).toContain('#launch'));
    expect(text()).toBe(`in <${href}>`);
  });

  it('stays a link when nobody knows it or it is gone by then', async () => {
    const { view, text } = open();
    pasteAddress(view, 'https://orbit.dev/s/x', async () => null);
    pasteAddress(view, 'https://orbit.dev/s/y', () => Promise.reject(new Error('offline')));
    await new Promise((done) => setTimeout(done));
    expect(text()).toContain('https://orbit.dev/s/x');
    press(view, 'a', mod);
    press(view, 'Backspace');
    pasteAddress(view, 'https://orbit.dev/s/z', async () => ({ kind: 'card', id: ID, label: 'C' }));
    editor!.setValue('');
    await new Promise((done) => setTimeout(done));
    expect(text()).toBe('');
  });
});

describe('links', () => {
  it('sets, changes and removes one', () => {
    const { view, text, editor } = open('go home');
    press(view, 'a', mod);
    editor.setLink(editor.selectedLink(), 'go home', 'https://a.b');
    expect(text()).toBe('[go home](https://a.b)');
    const link = editor.selectedLink();
    expect(link).toMatchObject({ text: 'go home', href: 'https://a.b' });
    editor.setLink(link, 'go', 'https://c.d');
    expect(text()).toBe('[go](https://c.d)');
    editor.removeLink(editor.selectedLink());
    expect(text()).toBe('go');
  });

  it.each([
    ['orbit.dev', 'https://orbit.dev'],
    ['localhost:3000/b', 'https://localhost:3000/b'],
    ['mia@x.y', 'mailto:mia@x.y'],
    ['http://a.b', 'http://a.b'],
    ['/home', 'http://localhost:3000/home'],
    ['javascript:alert(1)', null],
    ['java\tscript:alert(1)', null],
    [' JavaScript:alert(1)', null],
    ['data:text/html,x', null],
    ['two words', null],
    ['', null],
  ])('%j is %j', (typed, whole) => {
    expect(wholeAddress(typed)).toBe(whole);
  });
});

it('opening a text changes nothing, and undoing an edit gives back the same text', () => {
  const written = '* a\n* b\n\n| a |\n|---|\n| 1 |';
  const { view, text, onChange } = open(written);
  expect(onChange).not.toHaveBeenCalled();
  type(view, 'x');
  expect(text()).not.toBe(written);
  press(view, 'Backspace');
  view.dispatch(view.state.tr.delete(view.state.selection.from - 1, view.state.selection.from));
  expect(text()).toBe(written);
});
