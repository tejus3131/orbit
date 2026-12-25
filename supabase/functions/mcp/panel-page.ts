// The one panel (panels.ts): a page that shows boards, a board, a card, a
// person's work or what waits for them, and moves between them. It talks only
// to the app around it, through messages, and loads nothing from anywhere.
//
// Three rules hold it together:
//  - What people and agents wrote goes in as text, never as HTML.
//  - It calls the same tools as the agent, on the same connection, so it can do
//    nothing the agent may not, and Orbit counts it as the agent's. Unless the
//    person said this app may speak for their clicks: then each click spends a
//    code only the panel gets, counts as theirs, and can answer a question.
//  - What it tells the agent about a click names ids, never someone's text:
//    that goes into the agent's context unmarked.
export const PANEL_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Orbit</title>
<style>
:root{color-scheme:light dark;--bg:var(--color-background-primary,light-dark(#fff,#141312));--card:var(--color-background-secondary,light-dark(#f7f6f3,#1c1b19));--ink:var(--color-text-primary,light-dark(#1b1a18,#f2f0ea));--soft:var(--color-text-secondary,light-dark(#5f5c55,#a8a49a));--line:var(--color-border-primary,light-dark(#dedbd3,#34322e))}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;padding:12px;background:var(--bg);color:var(--ink);font:14px/1.45 var(--font-sans,system-ui,sans-serif);overflow-wrap:anywhere}
header{display:flex;align-items:center;gap:8px;margin-bottom:8px}
h1{font-size:15px;margin:0;font-weight:600;flex:1;outline:none}
h2{font-size:12px;margin:14px 0 6px;font-weight:600;color:var(--soft)}
p{margin:4px 0 0}
ul{margin:4px 0 0;padding-left:18px;color:var(--soft)}
.soft{color:var(--soft);font-size:12px}
.text{white-space:pre-wrap;margin-top:8px}
.box{padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);margin-top:6px}
.rows{border:1px solid var(--line);border-radius:8px;background:var(--card);overflow:hidden;margin-top:8px}
.rows .row{display:block;width:100%;text-align:left;padding:7px 12px;border:0;border-radius:0}
.rows .row+.row{border-top:1px solid var(--line)}
.rows .row:focus-visible{outline-offset:-2px}
.row strong{font-weight:500;display:block}
button.row:hover strong{text-decoration:underline}
[aria-pressed=true]{background:var(--card);border-color:var(--soft);font-weight:600}
.bar{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px;align-items:center}
.entry{flex-wrap:nowrap}
button,select,textarea,input{font:inherit;color:inherit}
button,select{background:none;border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
select option{color:#1b1a18;background:#fff}
textarea,input{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;flex:1;min-width:0;width:100%;resize:vertical}
button:hover:not(:disabled),select:hover{border-color:var(--soft)}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:2px solid var(--color-ring-primary,#d9b93b);outline-offset:1px}
h1:focus-visible{outline:none}
.main{background:#f2cf4a;border-color:#f2cf4a;color:#1b1a18;font-weight:600}
.link{border:0;padding:4px 0;color:var(--soft);text-decoration:underline}
#say{margin:0 0 8px}
</style>
</head>
<body>
<header><button id="back" type="button" hidden>Back</button><h1 id="title" tabindex="-1">Orbit</h1><button id="refresh" type="button" hidden>Refresh</button></header>
<p id="say" class="soft" role="status">Loading…</p>
<main id="view"></main>
<script>
(() => {
  const host = window.parent, waiting = new Map(), trail = [], did = [];
  let nextId = 1, turn = 0, canOpen = false, canCall = false, canTell = false, code = null, asked = null, away = false, settings = null;
  const $ = (id) => document.getElementById(id);
  const post = (message) => host.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    post({ id, method, params });
  });
  const say = (text) => { $('say').textContent = text || ''; $('say').hidden = !text; };
  const read = (result) => {
    const part = result && result.content && result.content.find((one) => one.type === 'text');
    const text = part ? part.text : 'Orbit sent no answer.';
    if (result && result.isError) throw new Error(text.replace(/^(Error: )?(ORB_[A-Z_]+ — )?/, ''));
    try { return JSON.parse(text); } catch { throw new Error(text); }
  };
  const call = async (name, args) => read(await ask('tools/call', { name, arguments: args }));

  /** Send a click with its code, or ask for the first one. Null: spent or old. */
  const press = async (args) => {
    const result = await ask('tools/call', { name: 'panel_click', arguments: args });
    settings = (result._meta && result._meta['orbit/settings']) || null;
    const data = read(result);
    code = (result._meta && result._meta['orbit/panel-code']) || null;
    return data.stale ? null : data;
  };
  /** Do clicks here count as the person's? Orbit says so by giving a code. */
  const settle = () => {
    if (!canCall) return Promise.resolve();
    if (!asked) {
      code = null;
      asked = press({}).catch(() => {});
    }
    return asked;
  };
  const change = async (action, args) => {
    if (!code) return call(action, args);
    const done = await press({ code, action, arguments: args });
    if (done) return done;
    // A panel left open: a new code, and the same click once more.
    asked = null;
    await settle();
    const again = code && (await press({ code, action, arguments: args }));
    if (!again) throw new Error('Nothing changed. Refresh and try again.');
    return again;
  };

  const add = (parent, tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
  };
  const button = (parent, text, onClick, className) => {
    const element = add(parent, 'button', text, className);
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
  };
  /** A field and its button. No form: the frame a panel lives in may not
   *  submit one, and then nothing happens at all. */
  const entry = (field, label, text, send) => {
    field.placeholder = label;
    field.setAttribute('aria-label', label);
    const go = () => { const value = field.value.trim(); if (value) send(value); else field.focus(); };
    const submit = button(field.parentNode, text, go);
    field.addEventListener('keydown', (event) => {
      const whole = field.tagName === 'INPUT' || event.metaKey || event.ctrlKey;
      if (event.key !== 'Enter' || event.isComposing || !whole || submit.disabled) return;
      event.preventDefault();
      go();
    });
  };
  const openLink = async (url) => {
    try {
      const result = await ask('ui/open-link', { url });
      if (result && result.isError) throw new Error();
      away = true;
    } catch { say('This app would not open the link: ' + url); }
  };
  const orbitLink = (parent, item, text, className) => {
    if (!item || !item.open_url) return;
    if (canOpen) button(parent, text, () => openLink(item.open_url), className);
    else add(parent, 'p', item.open_url, 'soft');
  };
  const when = (iso) => {
    const date = new Date(iso);
    return iso && !isNaN(date) ? date.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  };
  const names = (list) => (list || []).map((one) => (typeof one === 'string' ? one : one.name)).join(', ');

  /** Do one thing, say how it went, tell the agent, and show how it stands now:
   *  first with the change put in (patch), then as Orbit has it. */
  const act = async (tool, args, done, note, patch) => {
    const here = trail[trail.length - 1];
    for (const element of document.querySelectorAll('button,select')) element.disabled = true;
    say('Saving…');
    try {
      const result = await change(tool, args);
      did.push(note);
      if (canTell) ask('ui/update-model-context', { content: [{ type: 'text', text: 'In the Orbit panel your human ' + did.slice(-10).join('; then ') + '.' }] }).catch(() => {});
      if (trail[trail.length - 1] === here) {
        if (patch && here.data) patch(here.data, result);
        await show(here, done(result));
      }
    } catch (error) {
      for (const element of document.querySelectorAll('button,select')) element.disabled = false;
      say(error.message);
    }
  };

  const FIRST = 6;
  /** The first few, and the rest on request: a board can hold hundreds. */
  const some = (parent, items, draw, place, key) => {
    if (!items.length) return;
    const holder = add(parent, 'div', '', 'rows');
    // Opened once, it stays open when newer facts are drawn.
    const open = (place.opened = place.opened || new Set());
    const all = items.length <= FIRST || open.has(key);
    items.slice(0, all ? items.length : FIRST).forEach((item) => draw(holder, item));
    if (all) return;
    const more = button(parent, 'Show ' + (items.length - FIRST) + ' more', () => {
      open.add(key);
      const shown = holder.children.length;
      items.slice(FIRST).forEach((item) => draw(holder, item));
      more.remove();
      if (holder.children[shown]) holder.children[shown].focus();
    }, 'link');
  };
  const cardRow = (parent, card, about, access) => {
    const id = card.card_id || card.id;
    const row = canCall ? button(parent, '', () => go('card', id, card.title, card, access), 'row') : add(parent, 'div', '', 'row');
    add(row, 'strong', card.title);
    const facts = ['#' + card.number, about, card.priority, names(card.assignees),
      card.claim ? 'in work' : '', card.needs_you || card.open_questions ? 'waits for a person' : ''];
    add(row, 'span', facts.filter(Boolean).join(' · '), 'soft');
    if (card.status_line) add(row, 'p', card.status_line);
  };
  /** With cardId the person can answer here; without, they read. */
  const questions = (parent, list, cardId) => {
    for (const one of list || []) {
      add(parent, 'p', one.question);
      if ('answer' in one) {
        const line = add(parent, 'p', 'Answered: ' + one.answer);
        line.style.fontWeight = '600';
        const by = [one.answered_by_name, when(one.answered_at)].filter(Boolean).join(' · ');
        if (by) add(parent, 'p', by, 'soft');
        continue;
      }
      const label = (choice) => (choice === one.recommended ? choice + ' (recommended)' : choice);
      if (!cardId) {
        const choices = add(parent, 'ul');
        for (const choice of one.choices || []) add(choices, 'li', label(choice));
        continue;
      }
      const answer = (text) => act('answer_question', { card_id: cardId, question_id: one.question_id, answer: text }, () => 'Answered.', 'answered question ' + one.question_id + ' on card ' + cardId, () => said.set(one.question_id, text));
      const choices = add(parent, 'div', '', 'bar');
      for (const choice of one.choices || []) button(choices, label(choice), () => answer(choice), choice === one.recommended ? 'main' : '');
      const own = add(add(parent, 'div', '', 'bar entry'), 'input');
      own.maxLength = 2000;
      entry(own, 'Or answer in your own words', 'Send', answer);
    }
  };

  /** The lists a card can move to, by board: they seldom change. */
  const boardLists = new Map();
  /** Questions this panel has shown as waiting, by card: once answered, here or
   *  in Orbit, they stay with their answer instead of vanishing. */
  const shown = new Map();
  const remember = (items) => {
    for (const card of items) {
      const ids = shown.get(card.id) || new Set();
      for (const one of card.questions || []) ids.add(one.question_id);
      if (ids.size) shown.set(card.id, ids);
    }
  };

  const order = [];
  /** Answered here. A view drawn from memory must not offer the buttons again. */
  const said = new Map();
  const isOpen = (card) => (card.questions || []).some((one) => !('answer' in one));
  /** No question at all: its status line says what it needs. */
  const stillWaits = (card) => !card.settled && (isOpen(card) || !(card.questions || []).length);
  /** Cards without a question that were replied to or cleared here. They stay in
   *  view, with what was done, like an answered question. */
  const settled = new Map();
  const clear = (id, patch) => act('set_card_status', { card_id: id, needs_you: false }, () => 'Cleared.', 'cleared card ' + id + ', which no longer waits', patch);

  /** Why there is no button to answer with, and where to change that. */
  const whyNot = (parent) => {
    if (code || !canCall) return;
    const line = add(parent, 'p', 'To answer right here, turn on “Count my clicks there as mine” for this connection, under Panels. ', 'soft');
    if (settings && canOpen) button(line, 'Open its settings', () => openLink(settings), 'link');
  };

  const views = {
    boards: {
      load: () => call('list_boards', { limit: 100 }),
      title: () => 'Your boards',
      draw(view, data, place) {
        if (!data.items.length) return add(view, 'p', 'No boards here yet.', 'soft');
        some(view, data.items, (parent, board) => {
          const row = canCall ? button(parent, '', () => go('board', board.id, board.name), 'row') : add(parent, 'div', '', 'row');
          add(row, 'strong', board.name);
          if (board.your_access === 'view') add(row, 'span', 'You can look, not change', 'soft');
        }, place, 'all');
      },
    },
    board: {
      async load(id, given, early) {
        if (given) return given;
        const board = call('get_board', { board_id: id });
        // Its lists do not wait for its cards.
        board.then(early).catch(() => {});
        const cards = [];
        for (let cursor, page = 0; page < 5 && (page === 0 || cursor); page++) {
          const part = await call('get_cards', { board_id: id, limit: 200, ...(cursor ? { cursor } : {}) });
          cards.push(...part.items);
          cursor = part.next_cursor;
        }
        const data = await board;
        boardLists.set(id, data.lists);
        return { ...data, cards };
      },
      title: (data) => data.board.name,
      draw(view, data, place) {
        const mayEdit = canCall && data.board.your_access === 'edit' && !data.board.retired_at;
        const cardsOf = (list) => (data.cards || []).filter((card) => card.list_id === list.id);
        // One list at a time: a whole board is taller than any chat.
        const chosen = data.lists.find((list) => list.id === place.list)
          || data.lists.find((list) => (data.cards ? cardsOf(list).length : list.open_cards)) || data.lists[0];
        const tabs = add(view, 'div', '', 'bar');
        tabs.setAttribute('role', 'group');
        tabs.setAttribute('aria-label', 'Lists');
        for (const list of data.lists) {
          const count = data.cards ? cardsOf(list).length : list.open_cards || 0;
          if (!canCall) { add(tabs, 'span', list.name + ' · ' + count, 'soft'); continue; }
          const tab = button(tabs, list.name + ' · ' + count, () => {
            place.list = list.id;
            view.replaceChildren();
            views.board.draw(view, data, place);
            view.querySelector('[aria-pressed=true]').focus();
          });
          tab.setAttribute('aria-pressed', String(list === chosen));
        }
        if (chosen && data.cards) {
          const cards = cardsOf(chosen);
          if (!cards.length) add(view, 'p', 'No open cards in this list.', 'soft');
          some(view, cards, (parent, card) => cardRow(parent, card, '', { board_id: data.board.id, board_name: data.board.name, your_access: data.board.your_access }), place, chosen.id);
        }
        else if (chosen && canCall) add(view, 'p', 'Loading the cards…', 'soft');
        if (chosen && mayEdit) {
          const title = add(add(view, 'div', '', 'bar entry'), 'input');
          title.maxLength = 200;
          entry(title, 'Add a card to ' + chosen.name, 'Add', (text) => {
            place.list = chosen.id;
            return act('create_card', { list_id: chosen.id, title: text }, () => 'Added.', 'added a card to list ' + chosen.id);
          });
        }
        if (!data.lists.length) add(view, 'p', 'This board has no lists yet.', 'soft');
        orbitLink(add(view, 'div', '', 'bar'), data.board, 'Open in Orbit');
      },
    },
    card: {
      async load(id, given, early) {
        if (given) return { card: given };
        // The card first and alone: some apps send a panel's calls one by one.
        const card = await call('get_card', { card_id: id });
        early({ card, lists: boardLists.get(card.board_id) });
        const comments = call('list_comments', { card_id: id, order: 'newest', limit: 10 }).catch((error) => ({ error: error.message }));
        if (!boardLists.has(card.board_id)) {
          const board = await call('get_board', { board_id: card.board_id }).catch(() => null);
          if (board) boardLists.set(card.board_id, board.lists);
        }
        return { card, comments: await comments, lists: boardLists.get(card.board_id) };
      },
      title: (data) => data.card.title,
      draw(view, { card, comments, lists, partly }) {
        const mayEdit = canCall && card.your_access === 'edit';
        const facts = ['#' + card.number, card.board_name, card.resolved_at ? 'done' : card.list, card.priority, names(card.assignees), names(card.tags)];
        add(view, 'p', facts.filter(Boolean).join(' · '), 'soft');
        if (card.status_line) add(view, 'p', card.status_line);
        const open = (card.questions || []).filter((one) => !('answer' in one));
        const answers = mayEdit && !card.resolved_at && code;
        if ((card.questions || []).length) questions(add(view, 'div', '', 'box'), card.questions, answers && card.id);
        if (open.length && mayEdit && !card.resolved_at) whyNot(view);
        if (partly) add(view, 'p', 'Loading the rest…', 'soft');
        if (card.description) add(view, 'p', card.description, 'text');
        for (const link of card.links || [])
          if (canOpen && /^https?:/i.test(link.url)) button(add(view, 'div'), link.title || link.url, () => openLink(link.url), 'link');
          else add(view, 'p', link.url, 'soft');

        const bar = add(view, 'div', '', 'bar');
        orbitLink(bar, card, open.length && !answers ? 'Answer in Orbit' : 'Open in Orbit', open.length && !answers ? 'main' : '');
        if (mayEdit && card.resolved_at)
          button(bar, 'Reopen', () => act('unresolve_card', { card_id: card.id }, () => 'Reopened.', 'reopened card ' + card.id, (data) => { data.card.resolved_at = null; }));
        if (mayEdit && !card.resolved_at) {
          button(bar, 'Mark done', () => act('resolve_card', { card_id: card.id }, () => 'Done. Reopen it here if that was a mistake.', 'marked card ' + card.id + ' done', (data) => { data.card.resolved_at = new Date().toISOString(); }));
          if (code && card.needs_you && !open.length) button(bar, 'Clear', () => clear(card.id, (data) => { data.card.needs_you = false; }));
          if (card.list_id && lists && lists.length > 1) {
            const pick = add(bar, 'select');
            pick.setAttribute('aria-label', 'Move to another list');
            for (const list of lists) add(pick, 'option', (list.id === card.list_id ? '' : 'Move to ') + list.name).value = list.id;
            pick.value = card.list_id;
            pick.addEventListener('change', () => act('move_card', { card_id: card.id, list_id: pick.value }, (result) => (result.resolved ? 'Moved, and done: that list finishes cards.' : 'Moved.'), 'moved card ' + card.id + ' to list ' + pick.value, (data) => { data.card.list_id = pick.value; data.card.list = lists.find((list) => list.id === pick.value).name; }));
          }
          const rank = add(bar, 'select');
          rank.setAttribute('aria-label', 'Priority');
          for (const [value, text] of [['', 'No priority'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['urgent', 'Urgent']]) add(rank, 'option', text).value = value;
          rank.value = card.priority || '';
          rank.addEventListener('change', () => act('update_card', { card_id: card.id, priority: rank.value }, () => 'Priority changed.', 'changed the priority of card ' + card.id, (data) => { data.card.priority = rank.value; }));
        }

        if (partly || (!comments && !canCall)) return;
        add(view, 'h2', 'Latest comments');
        if (!comments) return add(view, 'p', 'Loading…', 'soft');
        if (comments.error) add(view, 'p', comments.error, 'soft');
        else if (!comments.items.length) add(view, 'p', 'None yet.', 'soft');
        for (const comment of [...(comments.items || [])].reverse()) {
          const box = add(view, 'div', '', 'box');
          const who = (comment.author_name || 'Someone') + (comment.agent ? "'s agent" : '');
          add(box, 'span', [who, when(comment.created_at)].filter(Boolean).join(' · '), 'soft');
          add(box, 'p', comment.deleted_at ? 'Deleted' : comment.body, 'text');
        }
        if (comments.error) return;
        const body = add(add(view, 'div', '', 'bar entry'), 'textarea');
        body.rows = 2;
        body.maxLength = 4000;
        entry(body, 'Write a comment', 'Comment', (text) =>
          act('add_comment', { card_id: card.id, body: text }, () => 'Comment added.', 'commented on card ' + card.id));
      },
    },
    my_work: {
      load: () => call('search', { type: 'card', assignee: 'me', limit: 50 }),
      title: () => 'Your work',
      draw(view, data, place) {
        if (!data.items.length) return add(view, 'p', 'No open cards are assigned to you.', 'soft');
        const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
        const items = [...data.items].sort((a, b) => (rank[a.priority] ?? 4) - (rank[b.priority] ?? 4));
        some(view, items, (parent, card) => cardRow(parent, card, card.board_name), place, 'all');
      },
    },
    waiting: {
      async load() {
        const { items } = await call('list_waiting_cards', {});
        remember(items);
        const open = new Set(items.flatMap((card) => card.questions.map((one) => one.question_id)));
        const changed = [...shown].filter(([, ids]) => [...ids].some((id) => !open.has(id))).slice(-10);
        const cards = await Promise.all(changed.map(([id]) => call('get_card', { card_id: id }).catch(() => null)));
        const answered = new Map();
        for (const card of cards.filter(Boolean)) {
          const questions = (card.questions || []).filter((one) => 'answer' in one && shown.get(card.id).has(one.question_id));
          if (questions.length) answered.set(card.id, { ...card, questions });
        }
        // A card keeps its place: it must not jump away under the pointer.
        const all = items.map((card) => {
          const done = answered.get(card.id);
          answered.delete(card.id);
          return done ? { ...card, questions: [...done.questions, ...card.questions] } : card;
        });
        // Still in the list: it waits for something new.
        for (const card of items) settled.delete(card.id);
        all.push(...settled.values());
        for (const card of [...all, ...answered.values()]) if (!order.includes(card.id)) order.push(card.id);
        return { items: [...all, ...answered.values()].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) };
      },
      title(data) {
        const left = data.items.filter(stillWaits).length;
        return left ? 'Waiting for you · ' + left : 'Waiting for you';
      },
      draw(view, data) {
        if (!data.items.some(stillWaits)) add(view, 'p', data.items.length ? 'All answered.' : 'Nothing waits for you.', 'soft');
        else if (data.items.some((card) => stillWaits(card) && card.can_edit)) whyNot(view);
        for (const card of data.items) {
          const box = add(view, 'div', '', 'box');
          add(box, 'strong', card.title);
          add(box, 'p', '#' + card.number + ' · ' + card.board_name, 'soft');
          if (card.status_line) add(box, 'p', card.status_line);
          const answers = code && card.can_edit && isOpen(card);
          questions(box, card.questions, answers && card.id);
          if (card.settled) add(box, 'p', card.settled).style.fontWeight = '600';
          const here = code && card.can_edit && stillWaits(card) && !isOpen(card);
          const finish = (words) => (now) => {
            const one = now.items.find((other) => other.id === card.id);
            one.settled = words;
            settled.set(card.id, one);
          };
          if (here) {
            const reply = add(add(box, 'div', '', 'bar entry'), 'input');
            reply.maxLength = 2000;
            entry(reply, 'Write a reply', 'Reply', (text) =>
              act('add_comment', { card_id: card.id, body: text }, () => 'Replied.', 'replied on card ' + card.id, finish('You replied: ' + text)));
          }
          const bar = add(box, 'div', '', 'bar');
          orbitLink(bar, card, isOpen(card) && !answers ? 'Answer in Orbit' : 'Open in Orbit', stillWaits(card) && !answers && !here ? 'main' : '');
          if (here) button(bar, 'Clear', () => clear(card.id, finish('Cleared.')));
          if (canCall) button(bar, 'See the card', () => go('card', card.id, card.title, card, { your_access: card.can_edit ? 'edit' : 'view', needs_you: stillWaits(card) }));
        }
      },
    },
  };

  let painted = '';
  const paint = (place, data) => {
    place.data = data;
    for (const card of [data.card, ...(data.items || [])])
      for (const one of (card && card.questions) || [])
        if (said.has(one.question_id) && !('answer' in one)) one.answer = said.get(one.question_id);
    // Nothing new: leave the page, and whatever has the focus, alone.
    const now = JSON.stringify([trail.length, place.view, place.id, !!code, data]);
    if (now === painted && !document.querySelector('#view :disabled')) return;
    painted = now;
    const box = document.createDocumentFragment();
    const page = add(box, 'div');
    // Its own box: a view may draw itself again.
    views[place.view].draw(add(page, 'div'), data, place);
    if (canCall && ['board', 'card'].includes(place.view)) add(page, 'p', code ? 'What you change here shows in Orbit as done by you.' : 'What you change here shows in Orbit as done by your agent.', 'soft').style.marginTop = '12px';
    $('title').textContent = views[place.view].title(data);
    $('view').replaceChildren(page);
  };
  /** Someone is writing: new facts must not take the field away. */
  const writing = () => {
    const field = document.activeElement;
    return !!field && /^(INPUT|TEXTAREA)$/.test(field.tagName) && !!field.value;
  };

  /** Draw a view with what is known of it, then with what is true now, unless
   *  the person went elsewhere meanwhile. */
  async function show(place, message, given, moved) {
    const mine = ++turn, known = !!place.data;
    const redraw = known && !!(moved || message);
    if (redraw) paint(place, place.data);
    if (moved && !known) { $('view').replaceChildren(); painted = ''; }
    if (moved) $('title').textContent = place.name || views[place.view].title(place.data || { items: [], card: {}, board: {} }) || '';
    say(message || (redraw ? '' : 'Loading…'));
    $('back').hidden = trail.length < 2;
    $('refresh').hidden = !canCall;
    $('back').disabled = $('refresh').disabled = false;
    if (moved) $('title').focus();
    try {
      const early = async (data) => {
        await settle();
        if (mine !== turn || (place.data && !place.data.partly) || writing()) return;
        paint(place, data);
        say(message);
      };
      const [data] = await Promise.all([views[place.view].load(place.id, given, early), settle()]);
      if (mine !== turn) return;
      say(message);
      if (!writing()) paint(place, data);
    } catch (error) {
      if (mine === turn) say(error.message);
    }
  }
  function go(view, id, name, card, more) {
    // What the row knew of the card is drawn until the card itself is here.
    const data = card && { card: { ...card, id, ...more }, lists: boardLists.get((more && more.board_id) || card.board_id), partly: true };
    trail.push({ view, id, name, data });
    void show(trail[trail.length - 1], '', undefined, true);
  }
  $('back').addEventListener('click', () => { trail.pop(); void show(trail[trail.length - 1], '', undefined, true); });
  $('refresh').addEventListener('click', () => { asked = null; boardLists.clear(); if (trail.length) void show(trail[trail.length - 1]); });

  // Back from Orbit, where they may just have answered.
  const back = () => {
    if (!away || !canCall || document.hidden || !trail.length || writing()) return;
    away = false;
    if (!code) asked = null;
    void show(trail[trail.length - 1]);
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
  document.documentElement.addEventListener('pointerenter', back);

  const start = (result) => {
    try {
      const data = read(result);
      if (!views[data.view]) throw new Error('This panel does not know what to show. Reconnect Orbit and ask again.');
      const id = data.view === 'card' ? data.id : data.view === 'board' ? data.board.id : undefined;
      trail.splice(0, trail.length, { view: data.view, id });
      // An app draws a panel again from the answer it kept, days later: what is
      // true now has to be read, or an answered question gets its buttons back.
      if (canCall) {
        if (data.view === 'waiting') remember(data.items);
        return show(trail[0]);
      }
      if (data.view === 'card' || data.view === 'board') return show(trail[0], '', data);
      views[data.view].load = () => data;
      return show(trail[0]);
    } catch (error) { say(error.message); }
  };
  const dress = (context) => {
    if (!context) return;
    if (context.theme) document.documentElement.style.colorScheme = context.theme;
    const variables = (context.styles && context.styles.variables) || {};
    for (const [name, value] of Object.entries(variables))
      if (name.startsWith('--') && value) document.documentElement.style.setProperty(name, value);
  };
  window.addEventListener('message', (event) => {
    if (event.source !== host) return;
    const message = event.data || {};
    if (message.method === 'ui/notifications/tool-result') return void start(message.params);
    if (message.method === 'ui/notifications/host-context-changed') return dress(message.params);
    if (message.method && message.id !== undefined) return post({ id: message.id, result: {} });
    const call = waiting.get(message.id);
    if (!call || message.method) return;
    waiting.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
  });
  new ResizeObserver(() => post({ method: 'ui/notifications/size-changed', params: { width: document.documentElement.scrollWidth, height: Math.ceil(document.body.getBoundingClientRect().height) } })).observe(document.body);
  ask('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'orbit', version: '1.0.0' }, appCapabilities: { availableDisplayModes: ['inline'] } }).then((hello) => {
    const can = hello.hostCapabilities || {};
    canOpen = !!can.openLinks;
    canCall = !!can.serverTools;
    canTell = !!can.updateModelContext;
    dress(hello.hostContext);
    post({ method: 'ui/notifications/initialized', params: {} });
  }, () => say('This app could not show the panel.'));
})();
</script>
</body>
</html>
`;
