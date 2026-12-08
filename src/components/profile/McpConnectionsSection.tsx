// Extracted from the profile route (card #137): the MCP connections
// panel — the connected agents (API tokens) with their manage links.
// Render-only: it reads the `my-tokens` selector and links out; the
// connection detail page owns the management ops.
import { For, Show, createMemo } from 'solid-js';

import { getMyTokens } from '../../lib/tokens';
import { brand } from '../../lib/brand';
import { Section } from './Section';

export function McpConnectionsSection() {
  const tokens = createMemo(() => getMyTokens());

  return (
    <Section title="MCP connections">
      <p class="-mt-1 mb-3 text-sm text-neutral-500 dark:text-neutral-400">
        AI agents connected through the sign-in flow. Connections act as your account — only with
        the permissions you granted. Tap one to change its name or access, or to revoke it.
      </p>
      <Show
        when={tokens().length > 0}
        fallback={
          <p class="text-sm text-neutral-400">
            No connections yet. Add {brand.name}
            's MCP server to your agent and sign in — the connection appears here.
          </p>
        }
      >
        <ul class="divide-y divide-neutral-200 dark:divide-neutral-800">
          <For each={tokens()}>
            {(token) => (
              <li>
                <a
                  href={`/home/agents/${token.id}`}
                  class="flex items-center gap-3 py-2.5 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <span class="min-w-0 flex-1">
                    <span class="block truncate font-medium">{token.name}</span>
                    <span class="block text-xs text-neutral-400">
                      created {new Date(token.created_at).toLocaleDateString()}
                      {token.last_used_at
                        ? ` · last used ${new Date(token.last_used_at).toLocaleDateString()}`
                        : ' · never used'}
                    </span>
                  </span>
                  <span class="text-xs text-neutral-400">Manage ›</span>
                </a>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Section>
  );
}
