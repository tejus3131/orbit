// The agents panel: what is connected (each links to its page, which owns
// the management ops) and how to connect one — copy the address, paste it
// into the agent, choose on the page it opens. Reads `my-tokens`.
import { For, Show, createMemo, createSignal } from 'solid-js';

import { brand } from '../../lib/brand';
import { getMyTokens } from '../../lib/tokens';
import { agentPath } from '../../lib/nav/addresses';
import { MCP_URL } from '../docs/mcp-reference';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';
import { Section } from './Section';

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

export function McpConnectionsSection() {
  const tokens = createMemo(() => getMyTokens());
  const [copied, setCopied] = createSignal(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(MCP_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      // No clipboard permission: the address is on screen to select.
    }
  };

  return (
    <>
      <Section
        title="Connected agents"
        hint={
          <>An agent acts as you. It can do only what you allow, and never more than you can.</>
        }
      >
        <Show
          when={tokens().length > 0}
          fallback={<p class="text-orb-text-3">No agents connected yet.</p>}
        >
          <ul class="divide-y divide-orb-line rounded-orb-md border border-orb-line">
            <For each={tokens()}>
              {(token) => (
                <li>
                  <a
                    href={agentPath(token.id)}
                    class={[
                      'flex items-center gap-orb-3 px-orb-3 py-orb-2 hover:bg-orb-bg-2',
                      FOCUS,
                    ]}
                  >
                    <span class="text-orb-text-3">
                      <Icon name="robot" size={20} />
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate font-medium">{token.name}</span>
                      <span class="block text-orb-sm text-orb-text-3">
                        {token.last_used_at ? `Last used ${day(token.last_used_at)}` : 'Never used'}
                        {` · connected ${day(token.created_at)}`}
                      </span>
                    </span>
                    <span class="text-orb-sm text-orb-text-2">Manage</span>
                  </a>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Section>

      <Section
        title="Connect an agent"
        hint={
          <>
            Paste this address into your agent. It opens a page here where you choose what it may
            do.
          </>
        }
      >
        <div class="flex flex-wrap items-center gap-orb-2">
          <code class="min-w-0 flex-1 rounded-orb-sm bg-orb-bg-1 px-orb-3 py-orb-2 font-orb-mono text-orb-sm break-all select-all">
            {MCP_URL}
          </code>
          <Button variant="secondary" onClick={() => void copy()}>
            {copied() ? 'Copied' : 'Copy address'}
          </Button>
          <span role="status" class="sr-only">
            {copied() ? 'Address copied' : ''}
          </span>
        </div>
        <p class="mt-orb-3">
          <a href="/docs/mcp" class="underline">
            Steps for Claude, Cursor, VS Code and others
          </a>
        </p>
        <p class="mt-orb-2 text-orb-text-2">
          Then{' '}
          <a href="/docs/mcp#skill" class="underline">
            add the {brand.name} skill
          </a>
          , so your agent knows how to work on your boards while you oversee it.
        </p>
      </Section>
    </>
  );
}
