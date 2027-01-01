// The MCP docs' first step: the address, and how each app takes it.
// Render-only; the endpoint comes from mcp-reference.ts.
import { Match, Switch, createSignal } from 'solid-js';

import { brand, serverName } from '../../lib/brand';
import { PanelBoundary } from '../PanelBoundary';
import { CodeBlock } from '../public/CodeBlock';
import { Tabs } from '../ui/Tabs';
import { MCP_URL } from './mcp-reference';

const AGENTS = '/home/agents';
const APPS = [
  { id: 'claude-code', label: 'Claude Code' },
  { id: 'vscode', label: 'VS Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'chat', label: 'Chat apps' },
];

const VSCODE = `{
  "servers": {
    "${serverName}": { "type": "http", "url": "${MCP_URL}" }
  }
}`;
const CURSOR = `{
  "mcpServers": {
    "${serverName}": { "url": "${MCP_URL}" }
  }
}`;
const TOKEN = `{
  "mcpServers": {
    "${serverName}": {
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer orb_YOUR_TOKEN" }
    }
  }
}`;

export function McpClientSetup() {
  const [app, setApp] = createSignal(APPS[0]!.id);
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-setup" route="docs">
      <section id="connect">
        <h2>1. Connect your app</h2>
        <p>Every app needs the same address:</p>
        <CodeBlock label="Address" code={MCP_URL} />
        <p>How you add it depends on the app you use.</p>
        <Tabs label="Your app" tabs={APPS} value={app()} onChange={setApp}>
          <Switch>
            <Match when={app() === 'claude-code'}>
              <CodeBlock
                label="Run in your terminal"
                code={`claude mcp add --transport http ${serverName} ${MCP_URL}`}
              />
              <p class="text-base">
                Then type <code>/mcp</code> in Claude Code, choose <code>{serverName}</code> and
                sign in.
              </p>
            </Match>
            <Match when={app() === 'vscode'}>
              <CodeBlock label=".vscode/mcp.json" code={VSCODE} />
            </Match>
            <Match when={app() === 'cursor'}>
              <CodeBlock label="~/.cursor/mcp.json" code={CURSOR} />
              <p class="text-base">Windsurf and most other apps take the same text.</p>
            </Match>
            <Match when={app() === 'chat'}>
              <p class="text-base">
                In Claude Desktop, claude.ai or ChatGPT, add a custom connector and paste the
                address above.
              </p>
            </Match>
          </Switch>
        </Tabs>

        <h3>Then sign in and choose</h3>
        <ol>
          <li>Your browser opens {brand.name} and asks what the agent may do.</li>
          <li>Pick the workspaces it may work in.</li>
          <li>For each one, tick what it may read, create, update or delete.</li>
        </ol>
        <p>
          You can change this or stop the agent at any time in{' '}
          <a href={AGENTS}>your profile → Agents</a>.
        </p>

        <h3>If your app asks for a token</h3>
        <p>
          Make one in <a href={AGENTS}>your profile → Agents</a> and put it in the app’s settings:
        </p>
        <CodeBlock label="Settings with a token" code={TOKEN} />
      </section>
    </PanelBoundary>
  );
}
