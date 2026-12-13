// Extracted from the MCP docs route (card #137): section 2 — the
// endpoint URL and the per-client connection snippets. Render-only;
// the endpoint comes from mcp-reference.ts.
import { PanelBoundary } from '../PanelBoundary';
import { brand } from '../../lib/brand';
import { MCP_URL } from './mcp-reference';

export function McpClientSetup() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-setup" route="docs">
      <>
        <h2 class="mt-8 text-lg font-semibold tracking-tight">
          2. Point your client at {brand.name}
        </h2>
        <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
          The endpoint is{' '}
          <code class="break-all rounded bg-neutral-100 px-1 py-0.5 text-xs dark:bg-neutral-800">
            {MCP_URL}
          </code>
        </p>
        <p class="mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          Claude Code (OAuth)
        </p>
        <pre class="mt-1 overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100">
          <code>{`claude mcp add --transport http ${brand.name.toLowerCase()} ${MCP_URL}`}</code>
        </pre>
        <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-300">
          Then, in Claude Code, type <code>/mcp</code>, choose {brand.name.toLowerCase()} and sign
          in.
        </p>
        <p class="mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          VS Code — .vscode/mcp.json (OAuth)
        </p>
        <pre class="mt-1 overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100">
          <code>{`{
  "servers": {
    "${brand.name.toLowerCase()}": { "type": "http", "url": "${MCP_URL}" }
  }
}`}</code>
        </pre>
        <p class="mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          Cursor — ~/.cursor/mcp.json · Windsurf · most other clients (OAuth)
        </p>
        <pre class="mt-1 overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100">
          <code>{`{
  "mcpServers": {
    "${brand.name.toLowerCase()}": { "url": "${MCP_URL}" }
  }
}`}</code>
        </pre>
        <p class="mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          Claude Desktop / claude.ai / ChatGPT: add a custom connector with the URL above.
        </p>
        <p class="mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          Any client, with a manual token
        </p>
        <pre class="mt-1 overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100">
          <code>{`{
  "mcpServers": {
    "orbit": {
      "url": "${MCP_URL}",
      "headers": { "Authorization": "Bearer orb_YOUR_TOKEN" }
    }
  }
}`}</code>
        </pre>
      </>
    </PanelBoundary>
  );
}
