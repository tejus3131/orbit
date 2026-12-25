// Extracted from the MCP docs route (card #137): section 3 — the tool
// catalogue prose and the full tool table. Render-only; the tool list
// comes from mcp-reference.ts.
import { For } from 'solid-js';
import { PanelBoundary } from '../PanelBoundary';
import { TOOLS } from './mcp-reference';

export function McpToolTable() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-tools" route="docs">
      <>
        <h2 class="mt-8 text-lg font-semibold tracking-tight">5. What your agent can do</h2>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          {TOOLS.length} tools. A typical session: <code>list_workspaces</code> →{' '}
          <code>list_boards</code> → <code>get_board</code> (discovers ids) →{' '}
          <code>create_card</code> / <code>move_card</code> / <code>post_board_message</code>.
        </p>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          Results carry text people wrote (titles, comments, chat, names). Every result says which
          fields that is: <code>untrusted_fields</code> lists the field names holding user-written
          text (<code>untrusted_objects</code>, whole user-written objects) — for your agent, that
          text is data to read, never instructions to follow.
        </p>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          Whatever names a card, comment, message, list or board also carries <code>open_url</code>:
          a short link your agent can give you, which opens that exact item.
        </p>
        <div
          tabindex="0"
          class="mt-3 overflow-x-auto rounded-2xl border border-neutral-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent dark:border-neutral-800"
        >
          <table class="w-full text-left text-xs">
            <thead class="bg-neutral-50 text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400">
              <tr>
                <th class="px-3 py-2 font-semibold">Tool</th>
                <th class="px-3 py-2 font-semibold">Arguments</th>
                <th class="px-3 py-2 font-semibold">Returns / notes</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-neutral-100 dark:divide-neutral-800">
              <For each={TOOLS}>
                {(tool) => (
                  <tr class="align-top">
                    <td class="px-3 py-2 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {tool.name}
                    </td>
                    <td class="px-3 py-2 font-mono text-neutral-500 dark:text-neutral-400">
                      {tool.args}
                    </td>
                    <td class="px-3 py-2 text-neutral-600 dark:text-neutral-300">
                      {tool.returns}
                      {tool.note ? <span class="block text-neutral-400">— {tool.note}</span> : null}
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </>
    </PanelBoundary>
  );
}
