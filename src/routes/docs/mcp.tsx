// The MCP connection docs — a hosted reference users read and agents use
// verbatim: endpoint, auth, client configs, and the full tool list with
// schemas. Static content (fast, crawlable, no session needed). A
// wiring route (L5 rule 6): the endpoint/error/tool reference data and
// the data-backed sections live in components/docs/.
import { MembershipWatch } from '../../components/MembershipWatch';
import { McpClientSetup } from '../../components/docs/McpClientSetup';
import { McpErrorCodes } from '../../components/docs/McpErrorCodes';
import { McpSkillSetup } from '../../components/docs/McpSkillSetup';
import { McpToolTable } from '../../components/docs/McpToolTable';
import { brand } from '../../lib/brand';
import { SeoHead } from '../../lib/seo';

export default function McpDocsPage() {
  return (
    <main class="mx-auto max-w-3xl px-4 py-10">
      <MembershipWatch />
      <SeoHead
        title={`MCP — ${brand.name}`}
        description={`Connect AI agents to ${brand.name} over the Model Context Protocol — boards, cards, chat, workspaces, under your permissions.`}
        path="/docs/mcp"
        image="/og/docs/mcp.png"
      />
      <p class="text-xs font-semibold uppercase tracking-wider text-orb-accent-text">
        {brand.name} docs
      </p>
      <h1 class="mt-1 text-2xl font-bold tracking-tight">Connect your AI agents (MCP)</h1>
      <p class="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
        {brand.name} speaks the{' '}
        <a
          href="https://modelcontextprotocol.io"
          class="font-medium text-orb-accent-text hover:underline"
        >
          Model Context Protocol
        </a>{' '}
        over streamable HTTP. A connected agent can do everything your account can do in the web app
        — boards, cards, comments, board chat, workspaces, teams, invites, notifications, your
        status — and nothing more: every operation runs as you, under the same row-level security
        the app uses.
      </p>

      <h2 class="mt-8 text-lg font-semibold tracking-tight">1. Connect</h2>
      <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
        OAuth-supporting clients (Claude Code, Claude Desktop and claude.ai, VS Code, Cursor,
        ChatGPT, Windsurf, MCP Inspector, …) connect with just the URL: they open {brand.name}'s
        consent page in your browser, you pick which workspaces it may act in and, per entity,
        exactly which actions (read, create, update, delete) it may take, and the client receives
        its token. If your client wants a manual token instead, mint one on your{' '}
        <a href="/home/agents" class="font-medium text-orb-accent-text hover:underline">
          Profile → MCP connections
        </a>{' '}
        page. Either way, revocation lives on that same profile page.
      </p>
      <p class="mt-3 text-sm text-neutral-600 dark:text-neutral-300">
        Every connection is named, and you choose exactly what it may do per workspace — entities
        (boards, cards, chat, tags…) and actions within them. Manage, re-permission, or revoke a
        connection any time on{' '}
        <a href="/home/agents" class="font-medium text-orb-accent-text hover:underline">
          Profile → MCP connections
        </a>
        . Revoking signs the agent out immediately; reconnecting means running the sign-in flow
        again.
      </p>

      <McpClientSetup />

      <McpSkillSetup />

      <McpToolTable />

      <h2 class="mt-8 text-lg font-semibold tracking-tight">Mentions</h2>
      <p class="mt-2 text-sm text-neutral-600 dark:text-neutral-300">
        Chat surfaces and card descriptions mention people, teams, and cards with link syntax:{' '}
        <code>[Name](team:UUID)</code> and <code>[Card title](card:UUID)</code> (cross-board cards
        render as “Board › Card”). A mention always names a team: a person’s id is the{' '}
        <code>person_id</code> from <code>list_workspace_members</code>, and group ids come from{' '}
        <code>list_teams</code>. A mention the target cannot see (no board access) is not delivered
        — the agent should call <code>check_mention_access</code> first, then grant or request
        access based on <code>can_grant</code> / <code>can_request</code>.
      </p>

      <h2 class="mt-8 text-lg font-semibold tracking-tight">Permissions, exactly</h2>
      <ul class="mt-2 list-disc space-y-1 pl-5 text-sm text-neutral-600 dark:text-neutral-300">
        <li>
          Every tool call runs <em>as you</em>, under the app's row-level security — an agent sees
          and touches only what you could.
        </li>
        <li>
          Workspace role rules apply: owners manage everything, admins manage members/teams/boards,
          members work where they have access.
        </li>
        <li>
          Per-board access matters too: <code>get_board</code> and <code>list_boards</code> carry{' '}
          <code>your_access</code> (<code>edit</code> or <code>view</code>) — on a view board,
          writes fail with an explicit read-only error instead of an opaque failure.
        </li>
        <li>
          Changing a connection’s permissions works at once, both ways. The agent does not have to
          reconnect: it sees every tool, and each call is checked against what you allow right now.
        </li>
        <li>
          Team ops follow the team-admin model; the invite allowlist applies to{' '}
          <code>invite_member</code>.
        </li>
        <li>
          <strong>Can be undone:</strong> <code>retire_board</code> (with <code>revive_board</code>
          ), <code>resolve_card</code> (with <code>unresolve_card</code>) and{' '}
          <code>deactivate_team</code> (with <code>reinstate_team</code>, but its members and board
          access are gone).
        </li>
        <li>
          <strong>Cannot be undone:</strong> <code>delete_list</code>, <code>merge_tags</code>,{' '}
          <code>delete_comment</code> and <code>delete_board_message</code>. Cards are never
          deleted.
        </li>
        <li>
          Every tool tells your AI app whether it only reads, changes something, or takes something
          away, so the app can ask you first.
        </li>
        <li>
          Four tools have clearer names: <code>delete_board</code> is now <code>retire_board</code>,{' '}
          <code>delete_team</code> is <code>deactivate_team</code>, <code>change_board_access</code>{' '}
          is <code>set_board_access</code> and <code>resolve_access_request</code> is{' '}
          <code>answer_access_request</code>. The old names keep working.
        </li>
      </ul>

      <McpErrorCodes />
    </main>
  );
}
