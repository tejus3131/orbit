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
select{appearance:none;padding-right:26px;background:linear-gradient(45deg,transparent 50%,currentColor 50%) right 14px center/4px 4px no-repeat,linear-gradient(-45deg,transparent 50%,currentColor 50%) right 10px center/4px 4px no-repeat}
select option{color:#1b1a18;background:#fff}
textarea,input{background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:6px 8px;flex:1;min-width:0;width:100%;resize:vertical}
button:hover:not(:disabled),select:hover{border-color:var(--soft)}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:2px solid var(--color-ring-primary,#d9b93b);outline-offset:1px}
h1:focus-visible{outline:none}
.main{background:#f2cf4a;border-color:#f2cf4a;color:#1b1a18;font-weight:600}
.link{border:0;padding:4px 0;color:var(--soft);text-decoration:underline}
#say{margin:0 0 8px}
.wait{position:relative}
.wait>*,.later{visibility:hidden}
.wait::after{content:'Checking…';position:absolute;left:0;top:50%;font-size:12px;color:var(--soft)}
</style>
</head>
<body>
<header><button id="back" type="button" hidden>Back</button><h1 id="title" tabindex="-1">Orbit</h1><button id="refresh" type="button" hidden>Refresh</button></header>
<p id="say" class="soft" role="status">Loading…</p>
<main id="view"></main>
<script>
(() => {
  const host = window.parent, waiting = new Map(), trail = [], did = [];
  let nextId = 1, turn = 0, canOpen = false, canCall = false, canTell = false, code = null, asked = null, away = false, settings = null, told = false, checked = false, bundles = true;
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
    if (result && result.isError) throw new Error(plain(text));
    try { return JSON.parse(text); } catch { throw new Error(text); }
  };
  const call = async (name, args) => read(await ask('tools/call', { name, arguments: args }));

  /** What came beside an answer: the next code, or where to allow clicks. */
  const take = (result) => {
    const beside = (result && result._meta) || {};
    settings = beside['orbit/settings'] || null;
    code = beside['orbit/panel-code'] || null;
    told = true;
  };
  /** Send a click with its code, or ask for the first one. Null: spent or old. */
  const press = async (args) => {
    const result = await ask('tools/call', { name: 'panel_click', arguments: args });
    settings = (result._meta && result._meta['orbit/settings']) || null;
    if (settings) told = true;
    // A refused click throws here, and leaves its code good.
    const data = read(result);
    take(result);
    return data.stale ? null : data;
  };
  /** Do clicks here count as the person's? Orbit says so by giving a code. */
  const settle = () => {
    if (!canCall) return Promise.resolve();
    if (!asked) {
      code = null;
      told = checked = false;
      asked = press({}).catch(() => {}).then(() => { checked = true; });
    }
    return asked;
  };
  /** Not known yet: whether this is still so, and whether clicks count. Until
   *  then a panel offers neither answer, and keeps the room for the buttons. */
  const pending = (place) => canCall && !place.failed && (!!place.old || !checked);
  /** What was read, by view: drawn at once the next time, and then checked. */
  const known = new Map(), tried = new Set();
  const key = (view, id) => view + ' ' + (id || '');
  const wish = (view, id) => ({ view, ...(id ? { [{ board: 'board_id', people: 'workspace_id' }[view] || 'card_id']: id } : {}) });
  const idOf = (want) => want.board_id || want.card_id || want.workspace_id;
  /** The lists a card can move to, by board: they seldom change. */
  const boardLists = new Map();
  /** An app connected before panel_load refuses it: read piece by piece. */
  const pieces = {
    boards: () => call('list_boards', { limit: 100 }),
    my_work: () => call('search', { type: 'card', assignee: 'me', limit: 50 }),
    waiting: () => call('list_waiting_cards', {}),
    people: ({ workspace_id }) => call('show_panel', { view: 'people', workspace_id }),
    board: async ({ board_id }) => {
      const cards = await call('get_cards', { board_id, limit: 100, include_description: true });
      return { ...(await call('get_board', { board_id })), cards: cards.items, next_cursor: cards.next_cursor };
    },
    card: async ({ card_id, lists }) => {
      const card = await call('get_card', { card_id });
      const comments = await call('list_comments', { card_id, order: 'newest', limit: 10 }).catch((error) => ({ error: error.message }));
      return { card, comments, lists: lists ? (await call('get_board', { board_id: card.board_id }).catch(() => ({}))).lists : undefined };
    },
  };
  /** A mention or a file is stored as [name](team:id): show its name. Names
   *  keep their special characters as &#91; and the like. */
  const readable = (text) => (text || '').replace(/\[([^[\]\n]{1,300})\]\((team|all|card|board|tag|message|comment|file|channel):[\w-]+\)/g, (_, name, kind) =>
    ({ team: '@', all: '@', file: 'File: ' }[kind] || '') + name.replace(/&#(38|60|91|92|93|96|124);/g, (_, code) => String.fromCharCode(Number(code))));
  const plain = (text) => text.replace(/^(Error: )?(ORB_[A-Z_]+ — )?/, '');
  /** Read several views in one request: an app may wait a second around each.
   *  The first also asks whether clicks count as the person's. */
  const pull = async (wants) => {
    let items;
    if (bundles) {
      const first = !asked;
      let done;
      if (first) { code = null; told = checked = false; asked = new Promise((resolve) => { done = resolve; }); }
      try {
        const result = await ask('tools/call', { name: 'panel_load', arguments: { wants, ...(first ? { code: true } : {}) } });
        const text = JSON.stringify(result.content || '');
        if (result.isError && !text.includes('ORB_')) bundles = false;
        else {
          if (first && !result.isError) take(result);
          items = read(result).items;
        }
      } catch (error) {
        if (error.code === undefined) throw error;
        bundles = false;
      } finally {
        if (first) { if (bundles) checked = true; else asked = null; done(); }
      }
    }
    if (!items) {
      void settle();
      items = [];
      for (const want of wants) {
        const place = { view: want.view, id: idOf(want) };
        try { items.push({ ...place, data: await pieces[want.view](want) }); } catch (error) { items.push({ ...place, error: error.message }); }
      }
    }
    for (const { view, id, data } of items) {
      if (!data) continue;
      if (view === 'board') boardLists.set(id, data.lists);
      if (view === 'card') {
        if (data.lists) boardLists.set(data.card.board_id, data.lists);
        data.lists = boardLists.get(data.card.board_id);
        if (data.comments && data.comments.error) data.comments.error = plain(data.comments.error);
      }
      known.set(key(view, id), data);
    }
    return items;
  };
  const pullOne = async (view, id, more) => {
    const [item] = await pull([{ ...wish(view, id), ...more }]);
    if (item.error) throw new Error(plain(item.error));
    return item.data;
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
        if (here.view === 'card' && here.data) spread(here.data.card);
        await show(here, done(result));
      }
    } catch (error) {
      for (const element of document.querySelectorAll('button,select')) element.disabled = false;
      say(error.message);
    }
  };

  /** A card changed here changes in the lists it was opened from too. */
  const spread = (card) => {
    for (const data of known.values())
      for (const name of ['cards', 'items']) {
        const row = (data[name] || []).find((one) => (one.card_id || one.id) === card.id);
        if (!row || !row.title) continue;
        if (card.resolved_at) data[name] = data[name].filter((one) => one !== row);
        else Object.assign(row, { list_id: card.list_id, list: card.list, priority: card.priority });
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
  /** With cardId the person can answer here; without, they read. Held: it is
   *  not known yet which. */
  const questions = (parent, list, cardId, held) => {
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
      if (!cardId && !held) {
        const choices = add(parent, 'ul');
        for (const choice of one.choices || []) add(choices, 'li', label(choice));
        continue;
      }
      const answer = (text) => act('answer_question', { card_id: cardId, question_id: one.question_id, answer: text }, () => 'Answered.', 'answered question ' + one.question_id + ' on card ' + cardId, () => said.set(one.question_id, text));
      const at = held ? add(parent, 'div', '', 'wait') : parent;
      const choices = add(at, 'div', '', 'bar');
      for (const choice of one.choices || []) button(choices, label(choice), () => answer(choice), choice === one.recommended ? 'main' : '');
      const own = add(add(at, 'div', '', 'bar entry'), 'input');
      own.maxLength = 2000;
      entry(own, 'Or answer in your own words', 'Send', answer);
    }
  };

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
  /** A board's row lacks these: the card has to be read. */
  const isPart = (card) => card.comments > 0 || card.open_questions > 0;
  const isOpen = (card) => (card.questions || []).some((one) => !('answer' in one));
  /** No question at all: its status line says what it needs. */
  const stillWaits = (card) => !card.settled && (isOpen(card) || !(card.questions || []).length);
  /** Cards without a question that were replied to or cleared here. They stay in
   *  view, with what was done, like an answered question. */
  const settled = new Map();
  const clear = (id, patch) => act('set_card_status', { card_id: id, needs_you: false }, () => 'Cleared.', 'cleared card ' + id + ', which no longer waits', patch);

  /** Why there is no button to answer with, and where to change that. */
  const whyNot = (parent) => {
    if (code || !canCall || !told) return;
    // Orbit sends the code or this link. Neither came: the app left it out.
    if (!settings) return add(parent, 'p', 'This app can’t count your clicks as yours yet, so answer in Orbit. Changing its settings won’t help.', 'soft');
    const line = add(parent, 'p', 'To answer right here, turn on “Count my clicks there as mine” for this connection, under Panels. ', 'soft');
    if (canOpen) button(line, 'Open its settings', () => openLink(settings), 'link');
  };

  /** The workspace of these boards, when it is one. */
  const only = (data) => {
    const all = [...new Set(data.items.map((board) => board.workspace_id).filter(Boolean))];
    return all.length === 1 ? all : [];
  };
  const ROLES = { owner: 'Owner', admin: 'Admin', member: 'Member' };

  const views = {
    people: {
      load: (id) => pullOne('people', id),
      title: (data) => (data.items.length ? 'People · ' + data.items.length + (data.next_cursor ? '+' : '') : 'People'),
      draw(view, data, place) {
        const mine = (data.items.find((one) => one.id === data.me) || {}).workspace_role;
        const leads = mine === 'owner' || mine === 'admin';
        // Orbit asks once more, and does it: a panel only opens the question.
        const ask = (one, change) => openLink(data.people_url + '?person=' + one.person_id + '&change=' + change);
        if (leads) add(view, 'p', canOpen ? 'You confirm every change in Orbit.' : 'Change roles in Orbit: ' + data.people_url, 'soft');
        some(view, data.items, (parent, one) => {
          const name = one.display_name || one.email;
          const box = add(parent, 'div', '', 'row');
          add(box, 'strong', name + (one.id === data.me ? ' (you)' : ''));
          if (one.email !== name) add(box, 'p', one.email, 'soft');
          const may = leads && canOpen && one.person_id && one.id !== data.me && (one.workspace_role !== 'owner' || mine === 'owner');
          if (!may) return add(box, 'p', ROLES[one.workspace_role], 'soft');
          const bar = add(box, 'div', '', 'bar');
          const role = add(bar, 'select');
          role.setAttribute('aria-label', 'Role of ' + name);
          for (const [value, label] of Object.entries(ROLES))
            if (value !== 'owner' || mine === 'owner') add(role, 'option', label).value = value;
          role.value = one.workspace_role;
          role.addEventListener('change', () => {
            const wanted = role.value;
            // Nothing has changed yet.
            role.value = one.workspace_role;
            void ask(one, wanted);
          });
          if (one.workspace_role !== 'owner') button(bar, 'Remove…', () => ask(one, 'remove'));
        }, place, 'all');
      },
    },
    boards: {
      load: () => pullOne('boards'),
      next: (data) => [...data.items.slice(0, 5).map((board) => wish('board', board.id)), ...only(data).map((id) => wish('people', id))],
      atOnce: 3,
      title: () => 'Your boards',
      draw(view, data, place) {
        if (!data.items.length) return add(view, 'p', 'No boards here yet.', 'soft');
        some(view, data.items, (parent, board) => {
          const row = canCall ? button(parent, '', () => go('board', board.id, board.name), 'row') : add(parent, 'div', '', 'row');
          add(row, 'strong', board.name);
          if (board.your_access === 'view') add(row, 'span', 'You can look, not change', 'soft');
        }, place, 'all');
        for (const id of canCall ? only(data) : []) button(add(view, 'div', '', 'bar'), 'People', () => go('people', id, 'People'));
      },
    },
    board: {
      async load(id) {
        const data = await pullOne('board', id);
        if (data.problem) throw new Error(plain(data.problem));
        for (let page = 0; data.next_cursor && page < 8; page++) {
          const part = await call('get_cards', { board_id: id, limit: 100, include_description: true, cursor: data.next_cursor });
          data.cards.push(...part.items);
          data.next_cursor = part.next_cursor;
        }
        return data;
      },
      // Its cards are whole but for what is said and asked on them.
      next(data, place) {
        const list = data.lists.find((one) => one.id === place.list);
        return list ? (data.cards || []).filter((card) => card.list_id === list.id).filter(isPart).map((card) => wish('card', card.id)) : [];
      },
      title: (data) => data.board.name,
      draw(view, data, place) {
        const mayEdit = canCall && !place.old && data.board.your_access === 'edit' && !data.board.retired_at;
        const cardsOf = (list) => (data.cards || []).filter((card) => card.list_id === list.id);
        // One list at a time: a whole board is taller than any chat.
        const chosen = data.lists.find((list) => list.id === place.list)
          || data.lists.find((list) => (data.cards ? cardsOf(list).length : list.open_cards)) || data.lists[0];
        if (chosen && data.cards) place.list = chosen.id;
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
            void ahead(place);
          });
          tab.setAttribute('aria-pressed', String(list === chosen));
        }
        if (chosen && data.cards) {
          const cards = cardsOf(chosen);
          if (!cards.length) add(view, 'p', 'No open cards in this list.', 'soft');
          some(view, cards, (parent, card) => cardRow(parent, card, '', { board_id: data.board.id, board_name: data.board.name, your_access: data.board.your_access, whole: !isPart(card) }), place, chosen.id);
        }
        else if (chosen && canCall) add(view, 'p', 'Loading the cards…', 'soft');
        if (chosen && mayEdit) {
          const title = add(add(view, 'div', '', 'bar entry'), 'input');
          title.maxLength = 200;
          entry(title, 'Add a card to ' + chosen.name, 'Add', (text) => {
            place.list = chosen.id;
            return act('create_card', { list_id: chosen.id, title: text }, () => 'Added.', 'added a card to list ' + chosen.id, (now, made) => { if (made.card_id) now.cards.push({ id: made.card_id, number: made.number, title: text, list_id: chosen.id, comments: 0 }); });
          });
        }
        if (!data.lists.length) add(view, 'p', 'This board has no lists yet.', 'soft');
        orbitLink(add(view, 'div', '', 'bar'), data.board, 'Open in Orbit');
      },
    },
    card: {
      load(id) {
        const seen = known.get(key('card', id));
        return pullOne('card', id, seen && seen.lists ? {} : { lists: true });
      },
      title: (data) => data.card.title,
      draw(view, { card, comments, lists, partly }, place) {
        const mayEdit = canCall && !place.old && card.your_access === 'edit';
        const facts = ['#' + card.number, card.board_name, card.resolved_at ? 'done' : card.list, card.priority, names(card.assignees), names(card.tags)];
        add(view, 'p', facts.filter(Boolean).join(' · '), 'soft');
        if (card.status_line) add(view, 'p', card.status_line);
        const open = (card.questions || []).filter((one) => !('answer' in one));
        const held = pending(place) && card.your_access === 'edit' && !card.resolved_at;
        const answers = !held && mayEdit && !card.resolved_at && code;
        if ((card.questions || []).length) questions(add(view, 'div', '', 'box'), card.questions, answers && card.id, held);
        if (open.length && !held && mayEdit && !card.resolved_at) whyNot(view);
        if (partly) add(view, 'p', 'Loading the rest…', 'soft');
        if (card.description) add(view, 'p', readable(card.description), 'text');
        for (const link of card.links || [])
          if (canOpen && /^https?:/i.test(link.url)) button(add(view, 'div'), link.title || link.url, () => openLink(link.url), 'link');
          else add(view, 'p', link.url, 'soft');

        const bar = add(view, 'div', '', 'bar');
        orbitLink(bar, card, open.length && !answers && !held ? 'Answer in Orbit' : 'Open in Orbit', open.length && !answers && !held ? 'main' : '');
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
          add(box, 'p', comment.deleted_at ? 'Deleted' : readable(comment.body), 'text');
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
      load: () => pullOne('my_work'),
      next: (data) => data.items.map((card) => wish('card', card.id)),
      title: () => 'Your work',
      draw(view, data, place) {
        if (!data.items.length) return add(view, 'p', 'No open cards are assigned to you.', 'soft');
        const rank = { urgent: 0, high: 1, medium: 2, low: 3 };
        const items = [...data.items].sort((a, b) => (rank[a.priority] ?? 4) - (rank[b.priority] ?? 4));
        some(view, items, (parent, card) => cardRow(parent, card, card.board_name), place, 'all');
      },
    },
    waiting: {
      next: (data) => data.items.map((card) => wish('card', card.id)),
      async load() {
        const { items } = await pullOne('waiting');
        remember(items);
        const open = new Set(items.flatMap((card) => card.questions.map((one) => one.question_id)));
        const changed = [...shown].filter(([, ids]) => [...ids].some((id) => !open.has(id))).slice(-10);
        const cards = [];
        for (let from = 0; from < changed.length; from += 6)
          for (const item of await pull(changed.slice(from, from + 6).map(([id]) => wish('card', id)))) cards.push(item.data && item.data.card);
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
      draw(view, data, place) {
        const checking = pending(place), live = code && !checking;
        if (!data.items.some(stillWaits)) add(view, 'p', data.items.length ? 'All answered.' : 'Nothing waits for you.', 'soft');
        else if (data.items.some((card) => stillWaits(card) && card.can_edit) && !checking) whyNot(view);
        for (const card of data.items) {
          const box = add(view, 'div', '', 'box');
          add(box, 'strong', card.title);
          add(box, 'p', '#' + card.number + ' · ' + card.board_name, 'soft');
          if (card.status_line) add(box, 'p', card.status_line);
          const held = checking && card.can_edit && stillWaits(card);
          const answers = live && card.can_edit && isOpen(card);
          questions(box, card.questions, answers && card.id, held);
          if (card.settled) add(box, 'p', card.settled).style.fontWeight = '600';
          const here = (live || held) && card.can_edit && stillWaits(card) && !isOpen(card);
          const finish = (words) => (now) => {
            const one = now.items.find((other) => other.id === card.id);
            one.settled = words;
            settled.set(card.id, one);
          };
          if (here) {
            const reply = add(add(held ? add(box, 'div', '', 'wait') : box, 'div', '', 'bar entry'), 'input');
            reply.maxLength = 2000;
            entry(reply, 'Write a reply', 'Reply', (text) =>
              act('add_comment', { card_id: card.id, body: text }, () => 'Replied.', 'replied on card ' + card.id, finish('You replied: ' + text)));
          }
          const bar = add(box, 'div', '', 'bar');
          orbitLink(bar, card, isOpen(card) && !answers && !held ? 'Answer in Orbit' : 'Open in Orbit', stillWaits(card) && !answers && !here && !held ? 'main' : '');
          if (canCall) button(bar, 'See the card', () => go('card', card.id, card.title, card, { your_access: card.can_edit ? 'edit' : 'view', needs_you: stillWaits(card) }));
          if (here) button(bar, 'Clear', () => clear(card.id, finish('Cleared.')), held ? 'later' : '');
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
    const now = JSON.stringify([trail.length, place.view, place.id, !!code, !!place.old, pending(place), data]);
    if (now === painted && !document.querySelector('#view :disabled')) return;
    painted = now;
    const box = document.createDocumentFragment();
    const page = add(box, 'div');
    // Its own box: a view may draw itself again.
    views[place.view].draw(add(page, 'div'), data, place);
    if (canCall && ['board', 'card'].includes(place.view)) add(page, 'p', code ? 'What you change here shows in Orbit as done by you.' : 'What you change here shows in Orbit as done by your agent.', pending(place) ? 'soft later' : 'soft').style.marginTop = '12px';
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
    const mine = ++turn, drawn = !!place.data;
    const redraw = drawn && !!(moved || message || place.old);
    place.failed = false;
    if (redraw) paint(place, place.data);
    if (moved && !drawn) { $('view').replaceChildren(); painted = ''; }
    if (moved) $('title').textContent = place.name || views[place.view].title(place.data || { items: [], card: {}, board: {} }) || '';
    say(message || (place.old || redraw ? '' : 'Loading…'));
    // In the button, not on a line of its own that would move the page twice.
    $('refresh').textContent = place.old ? 'Checking…' : 'Refresh';
    $('back').hidden = trail.length < 2;
    $('refresh').hidden = !canCall;
    $('back').disabled = $('refresh').disabled = false;
    if (moved) $('title').focus();
    try {
      const loading = given || views[place.view].load(place.id);
      const [data] = await Promise.all([loading, settle()]);
      if (place.view === 'board' || place.view === 'waiting') known.set(key(place.view, place.id), data);
      if (mine !== turn) return;
      place.old = false;
      $('refresh').textContent = 'Refresh';
      say(message);
      if (!writing()) paint(place, data);
      void ahead(place);
    } catch (error) {
      if (mine !== turn) return;
      $('refresh').textContent = 'Refresh';
      place.failed = true;
      if (place.data && !writing()) paint(place, place.data);
      say(error.message);
    }
  }
  /** Read what the person is likely to open next, while they look. */
  async function ahead(place) {
    const mine = turn, view = views[place.view];
    if (!bundles || !canCall || !view.next || !place.data) return;
    for (let round = 0; round < 2; round++) {
      const wants = view.next(place.data, place).slice(0, FIRST).filter((want) => {
        const id = key(want.view, idOf(want));
        return !known.has(id) && !tried.has(id);
      }).slice(0, view.atOnce || FIRST);
      // A click made meanwhile goes first.
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (!wants.length || mine !== turn) return;
      for (const want of wants) tried.add(key(want.view, idOf(want)));
      await pull(wants).catch(() => {});
      if (mine !== turn) return;
    }
  }
  function go(view, id, name, card, more) {
    // Drawn at once: the view as it was read before, or what the row knew.
    let data = known.get(key(view, id));
    if (!data && card) {
      const { whole, ...rest } = more || {};
      data = { card: { ...card, id, ...rest }, lists: boardLists.get(rest.board_id || card.board_id), partly: !whole, comments: whole ? { items: [] } : undefined };
    }
    trail.push({ view, id, name, data });
    void show(trail[trail.length - 1], '', undefined, true);
  }
  $('back').addEventListener('click', () => { trail.pop(); void show(trail[trail.length - 1], '', undefined, true); });
  $('refresh').addEventListener('click', () => { asked = null; boardLists.clear(); known.clear(); tried.clear(); if (trail.length) void show(trail[trail.length - 1]); });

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
      const id = data.view === 'card' ? data.id : data.view === 'board' ? data.board.id : data.workspace_id;
      trail.splice(0, trail.length, { view: data.view, id });
      // An app draws a panel again from the answer it kept, days later. It is
      // shown at once, but nothing can be changed or answered until it is read
      // anew: an answered question must not get its buttons back.
      if (canCall) {
        if (data.view === 'waiting') remember(data.items);
        trail[0].data = data.view === 'card' ? { card: data } : data;
        trail[0].old = true;
        return show(trail[0]);
      }
      return show(trail[0], '', data.view === 'card' ? { card: data } : data);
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
    if (message.error) call.reject(Object.assign(new Error(message.error.message), { code: message.error.code || 0 })); else call.resolve(message.result);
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
