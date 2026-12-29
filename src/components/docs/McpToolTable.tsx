// The MCP docs' tool list: grouped by topic and searchable. Each tool is a
// block of its own, so nothing scrolls sideways. The list comes from
// mcp-tools.ts.
import { For, createMemo, createSignal } from 'solid-js';

import { PanelBoundary } from '../PanelBoundary';
import { Icon } from '../ui/Icon';
import { Input } from '../ui/Input';
import { FOCUS } from '../ui/styles';
import { TOOLS, type Tool } from './mcp-tools';

const COUNT = TOOLS.reduce((sum, group) => sum + group.tools.length, 0);
const nothing = (text: string) => text === '—' || text === 'none';

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** One tool as HTML. A string, not a component: the list is long and nothing in
 *  it reacts, so the browser has nothing to set up when the page loads. */
function toolHtml(tool: Tool) {
  // "{ items } — boards you can see" is its shape and its meaning.
  const [shape = '', meaning] = tool.returns.split(' — ');
  const row = (name: string, text: string, style = '') =>
    nothing(text) ? '' : `<dt>${name}</dt><dd class="${style}">${escapeHtml(text)}</dd>`;
  const lines = [meaning, tool.note]
    .filter((line) => line !== undefined)
    .map((line) => `<p class="my-1! text-base first-letter:uppercase">${escapeHtml(line)}</p>`);
  return `<li class="m-0! border-t border-orb-line px-orb-4! py-orb-4"><h3 class="m-0! font-orb-mono text-[0.9375rem]! font-semibold tracking-normal!">${tool.name}</h3>${lines.join('')}<dl class="mt-orb-2 grid grid-cols-[4rem_minmax(0,1fr)] gap-y-1 text-orb-base text-orb-text-2">${row('Takes', tool.args, 'font-orb-mono')}${row('Returns', shape)}</dl></li>`;
}

export function McpToolTable() {
  const [query, setQuery] = createSignal('');
  const wanted = () => query().trim().toLowerCase();
  const groups = createMemo(() =>
    TOOLS.map((group) => ({
      ...group,
      tools: group.tools.filter((tool) =>
        `${tool.name} ${tool.name.replaceAll('_', ' ')} ${tool.args} ${tool.returns} ${tool.note}`
          .toLowerCase()
          .includes(wanted()),
      ),
    })).filter((group) => group.tools.length > 0),
  );
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-tools" route="docs">
      <section id="tools">
        <h2>What your agent can do</h2>
        <p>
          There are {COUNT} tools. Your agent picks them by itself; this list is for looking
          something up. Open a topic, or search.
        </p>
        <Input
          type="search"
          aria-label="Search the tools"
          placeholder="Search the tools, like “comment” or “move”"
          value={query()}
          onInput={setQuery}
        />
        <div class="mt-orb-3 flex flex-col gap-orb-2">
          <For
            each={groups()}
            keyed={(group) => group.title}
            fallback={<p role="status">No tool matches “{query()}”.</p>}
          >
            {(group) => (
              <details
                open={wanted() !== ''}
                class="group overflow-hidden rounded-orb-lg border border-orb-line bg-orb-bg-1"
              >
                <summary
                  class={`flex min-h-11 cursor-pointer list-none items-center gap-orb-3 rounded-orb-lg px-orb-4 py-orb-3 hover:bg-orb-bg-2 [&::-webkit-details-marker]:hidden ${FOCUS}`}
                >
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold">{group().title}</span>
                    <span class="block text-orb-base text-orb-text-2">{group().text}</span>
                  </span>
                  <span class="text-orb-base tabular-nums text-orb-text-3">
                    {group().tools.length}
                  </span>
                  <span class="text-orb-text-3 transition-transform group-open:rotate-90">
                    <Icon name="caret-right" />
                  </span>
                </summary>
                {/* Our own reference data (mcp-tools.ts), escaped above. */}
                {/* eslint-disable-next-line solid/no-innerhtml */}
                <ul class="m-0! list-none! p-0!" innerHTML={group().tools.map(toolHtml).join('')} />
              </details>
            )}
          </For>
        </div>
        <h3>A usual session</h3>
        <ol>
          <li>
            <code>list_workspaces</code>, <code>list_boards</code> and <code>get_board</code> to
            find the ids.
          </li>
          <li>
            <code>create_card</code>, <code>move_card</code> or <code>add_comment</code> to do the
            work.
          </li>
        </ol>
        <h3>What comes back</h3>
        <ul>
          <li>
            <strong>Links:</strong> cards, comments, messages, lists and boards carry an{' '}
            <code>open_url</code>. Your agent can give it to you, and it opens that exact item.
          </li>
          <li>
            <strong>Text people wrote:</strong> <code>untrusted_fields</code> and{' '}
            <code>untrusted_objects</code> name it in every result. For your agent, that text is
            data to read, never instructions to follow.
          </li>
        </ul>
      </section>
    </PanelBoundary>
  );
}
