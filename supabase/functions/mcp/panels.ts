// Panels: small pages an AI app shows beside a tool's answer (the MCP Apps
// extension, spec 2026-01-26). A page talks only to the app around it, through
// messages, and loads nothing from anywhere. An app without panels reads the
// tool's text, so nothing here may be the only place something is said.

/** The extension's name, as client and server announce it. */
export const PANELS = 'io.modelcontextprotocol/ui';
export const WAITING_PANEL = 'ui://orbit/waiting-cards';

const MIME = 'text/html;profile=mcp-app';

// Everything a person or an agent wrote goes in as text, never as HTML.
// Answering opens the card in Orbit: a tool that answers could be called by the
// agent that asked, in an app that does not keep it for people.
const waitingHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Waiting for you</title>
<style>
:root{color-scheme:light dark;--bg:var(--color-background-primary,light-dark(#fff,#141312));--card:var(--color-background-secondary,light-dark(#f7f6f3,#1c1b19));--ink:var(--color-text-primary,light-dark(#1b1a18,#f2f0ea));--soft:var(--color-text-secondary,light-dark(#5f5c55,#a8a49a));--line:var(--color-border-primary,light-dark(#dedbd3,#34322e))}
*{box-sizing:border-box}
body{margin:0;padding:12px;background:var(--bg);color:var(--ink);font:14px/1.45 var(--font-sans,system-ui,sans-serif)}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
h1{font-size:14px;margin:0;font-weight:600}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
li{padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--card)}
h2{font-size:14px;margin:0;font-weight:600;overflow-wrap:anywhere}
p{margin:4px 0 0;overflow-wrap:anywhere}
#note{margin:0 0 8px}
.soft{color:var(--soft);font-size:12px}
.choices{display:block;list-style:disc;padding-left:18px;margin-top:2px;color:var(--soft)}
.choices li{padding:0;border:0;background:none;overflow-wrap:anywhere}
button{font:inherit;color:inherit;background:none;border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
button:hover{border-color:var(--soft)}
button:focus-visible{outline:2px solid var(--color-ring-primary,#d9b93b);outline-offset:1px}
.answer{margin-top:10px;background:#f2cf4a;border-color:#f2cf4a;color:#1b1a18;font-weight:600}
</style>
</head>
<body>
<header><h1 id="title">Waiting for you</h1><button id="refresh" type="button" hidden>Refresh</button></header>
<p id="note" class="soft" role="status">Loading\u2026</p>
<ul id="cards"></ul>
<script>
(() => {
  const host = window.parent, waiting = new Map();
  let nextId = 1, canOpen = false;
  const $ = (id) => document.getElementById(id);
  const post = (message) => host.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    post({ id, method, params });
  });
  const add = (parent, tag, text, className) => {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (className) element.className = className;
    parent.append(element);
    return element;
  };
  const dress = (context) => {
    if (!context) return;
    if (context.theme) document.documentElement.style.colorScheme = context.theme;
    const variables = (context.styles && context.styles.variables) || {};
    for (const [name, value] of Object.entries(variables))
      if (name.startsWith('--') && value) document.documentElement.style.setProperty(name, value);
  };
  const open = async (url) => {
    try {
      const result = await ask('ui/open-link', { url });
      if (result && result.isError) throw new Error();
    } catch {
      $('note').textContent = 'This app would not open the link. The card is at ' + url;
      $('note').hidden = false;
    }
  };
  const draw = (result) => {
    const text = result && result.content && result.content.find((part) => part.type === 'text');
    let data = null;
    try { data = JSON.parse(text.text); } catch { /* an error, in words */ }
    const list = $('cards');
    list.replaceChildren();
    if (!data || !Array.isArray(data.items) || result.isError) {
      $('note').textContent = text ? text.text.replace(/^ORB_[A-Z_]+: /, '') : 'Orbit sent no answer.';
      $('note').hidden = false;
      return;
    }
    $('title').textContent = data.items.length ? 'Waiting for you \u00b7 ' + data.items.length : 'Waiting for you';
    $('note').hidden = data.items.length > 0;
    $('note').textContent = 'Nothing waits for you.';
    for (const card of data.items) {
      const item = add(list, 'li');
      add(item, 'h2', card.title);
      add(item, 'p', '#' + card.number + ' \u00b7 ' + card.board_name, 'soft');
      if (card.status_line) add(item, 'p', card.status_line);
      for (const asked of card.questions || []) {
        add(item, 'p', asked.question);
        const choices = add(item, 'ul', '', 'choices');
        for (const choice of asked.choices || [])
          add(choices, 'li', choice === asked.recommended ? choice + ' (recommended)' : choice);
      }
      if (!card.open_url) continue;
      if (canOpen) {
        const go = add(item, 'button', card.questions && card.questions.length ? 'Answer in Orbit' : 'Open in Orbit', 'answer');
        go.type = 'button';
        go.setAttribute('aria-label', go.textContent + ': ' + card.title);
        go.addEventListener('click', () => open(card.open_url));
      } else add(item, 'p', card.open_url, 'soft');
    }
  };
  const refresh = async () => {
    $('refresh').disabled = true;
    try { draw(await ask('tools/call', { name: 'list_waiting_cards', arguments: {} })); }
    catch { $('note').textContent = 'Could not refresh. Ask again in the chat.'; $('note').hidden = false; }
    $('refresh').disabled = false;
  };
  window.addEventListener('message', (event) => {
    if (event.source !== host) return;
    const message = event.data || {};
    if (message.method === 'ui/notifications/tool-result') return draw(message.params);
    if (message.method === 'ui/notifications/host-context-changed') return dress(message.params);
    if (message.method && message.id !== undefined) return post({ id: message.id, result: {} });
    const call = waiting.get(message.id);
    if (!call || message.method) return;
    waiting.delete(message.id);
    if (message.error) call.reject(new Error(message.error.message)); else call.resolve(message.result);
  });
  $('refresh').addEventListener('click', refresh);
  new ResizeObserver(() => post({ method: 'ui/notifications/size-changed', params: { width: document.documentElement.scrollWidth, height: Math.ceil(document.body.getBoundingClientRect().height) } })).observe(document.body);
  ask('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'orbit-waiting-cards', version: '1.0.0' }, appCapabilities: { availableDisplayModes: ['inline'] } }).then((hello) => {
    const can = hello.hostCapabilities || {};
    canOpen = !!can.openLinks;
    $('refresh').hidden = !can.serverTools;
    dress(hello.hostContext);
    post({ method: 'ui/notifications/initialized', params: {} });
  }, () => { $('note').textContent = 'This app could not show the panel.'; });
})();
</script>
</body>
</html>
`;

const PAGES = [
  {
    uri: WAITING_PANEL,
    name: 'Cards waiting for you',
    description: 'The cards that wait for the person, each with a way to answer it in Orbit.',
    html: waitingHtml,
  },
];

export const panelList = () =>
  PAGES.map(({ uri, name, description }) => ({ uri, name, description, mimeType: MIME }));

/** The page at this address, or null. */
export function readPanel(uri: string) {
  const page = PAGES.find((one) => one.uri === uri);
  return page
    ? [{ uri, mimeType: MIME, text: page.html, _meta: { ui: { prefersBorder: true } } }]
    : null;
}
