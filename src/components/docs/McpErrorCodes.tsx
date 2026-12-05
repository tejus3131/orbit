// Extracted from the MCP docs route (card #137): the error-codes
// section — the prose on typed refusals and the catalogue table.
// Render-only; the catalogue comes from mcp-reference.ts.
import { For } from 'solid-js';
import { PanelBoundary } from '../PanelBoundary';
import { ERROR_CODES } from './mcp-reference';

export function McpErrorCodes() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-error-codes" route="docs">
      <>
        <h2 class="mt-8 text-lg font-semibold tracking-tight">Error codes</h2>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          A refusal from Orbit's own checks is typed:{' '}
          <code>Error: ORB_&lt;CODE&gt; — the specific reason</code>. Key your retry and permission
          logic on the code; read the text after the dash for what actually happened. An error with
          no code is unexpected. Two codes are easy to confuse and deliberately distinct:{' '}
          <code>ORB_OUT_OF_SCOPE</code> is the connection's boundary (your human can widen it),{' '}
          <code>ORB_FORBIDDEN</code> is their role (no connection can ever do it).
        </p>
        <div
          tabindex="0"
          class="mt-3 overflow-x-auto rounded-2xl border border-neutral-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orb-accent dark:border-neutral-800"
        >
          <table class="w-full text-left text-xs">
            <thead class="bg-neutral-50 text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400">
              <tr>
                <th class="px-3 py-2 font-semibold">Code</th>
                <th class="px-3 py-2 font-semibold">Meaning</th>
                <th class="px-3 py-2 font-semibold">What your agent should do</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-neutral-100 dark:divide-neutral-800">
              <For each={ERROR_CODES}>
                {(error) => (
                  <tr class="align-top">
                    <td class="px-3 py-2 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                      {error.code}
                    </td>
                    <td class="px-3 py-2 text-neutral-600 dark:text-neutral-300">
                      {error.meaning}
                    </td>
                    <td class="px-3 py-2 text-neutral-600 dark:text-neutral-300">{error.action}</td>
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
