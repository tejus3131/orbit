// The MCP connection docs: how to connect an agent, what it can do and what
// limits it. Static (fast, crawlable, no session needed). A wiring route (L5
// rule 6): the reference data and its sections live in components/docs/.
import { Loading, lazy } from 'solid-js';

import { MembershipWatch } from '../../components/MembershipWatch';
import { McpClientSetup } from '../../components/docs/McpClientSetup';
import { McpErrorCodes } from '../../components/docs/McpErrorCodes';
import { McpSkillSetup } from '../../components/docs/McpSkillSetup';
import { PublicFooter } from '../../components/PublicFooter';
import { ContentPage, Facts } from '../../components/public/ContentPage';
import { brand } from '../../lib/brand';
import { SeoHead } from '../../lib/seo';

// The long list comes as its own file: the rest of the page answers before it.
const McpToolTable = lazy(() =>
  import('../../components/docs/McpToolTable').then((module) => ({ default: module.McpToolTable })),
);

const CONTENTS = [
  { id: 'connect', title: '1. Connect your app' },
  { id: 'skill', title: `2. Add the ${brand.name} skill` },
  { id: 'rules', title: '3. Set the rules' },
  { id: 'tools', title: 'What your agent can do' },
  { id: 'permissions', title: 'What limits it' },
  { id: 'undo', title: 'What can be undone' },
  { id: 'mentions', title: 'Mentions' },
  { id: 'errors', title: 'Error codes' },
];

export default function McpDocsPage() {
  return (
    <>
      <SeoHead
        title={`MCP — ${brand.name}`}
        description={`Connect AI agents to ${brand.name} over the Model Context Protocol — boards, cards, chat, workspaces, under your permissions.`}
        path="/docs/mcp"
        image="/og/docs/mcp.png"
      />
      <MembershipWatch />
      <ContentPage
        title="Connect your AI agents"
        lead={
          <>
            Give your agent one address, and it can work on your boards: read cards, write comments,
            move work along. It acts as you, with only the access you choose.
          </>
        }
        meta={
          <>
            {brand.name} speaks the{' '}
            <a href="https://modelcontextprotocol.io" class="underline underline-offset-2">
              Model Context Protocol
            </a>{' '}
            (MCP) over streamable HTTP.
          </>
        }
        contents={CONTENTS}
      >
        <McpClientSetup />
        <McpSkillSetup />
        <Loading fallback={<section id="tools" class="min-h-dvh" />}>
          <McpToolTable />
        </Loading>

        <section id="permissions">
          <h2>What limits it</h2>
          <Facts
            rows={[
              {
                name: 'Your own access',
                text: 'Every call runs as you. An agent sees and touches only what you could, and never more.',
              },
              {
                name: 'The connection',
                text: 'You choose the workspaces and, for each, the actions. A change works at once, without reconnecting: the agent sees every tool, and each call is checked against what you allow right now.',
              },
              {
                name: 'Your role',
                text: 'Owners manage everything. Admins manage members, teams and boards. Members work where they have access.',
              },
              {
                name: 'The board',
                text: (
                  <>
                    <code>get_board</code> and <code>list_boards</code> say <code>your_access</code>
                    : <code>edit</code> or <code>view</code>. On a view board, changes fail with a
                    clear read-only error.
                  </>
                ),
              },
              {
                name: 'Your AI app',
                text: 'Every tool says whether it only reads, changes something or takes something away, so the app can ask you first.',
              },
            ]}
          />
        </section>

        <section id="undo">
          <h2>What can be undone</h2>
          <Facts
            rows={[
              {
                name: 'Can be undone',
                text: (
                  <ul>
                    <li>
                      <code>retire_board</code>, with <code>revive_board</code>
                    </li>
                    <li>
                      <code>resolve_card</code>, with <code>unresolve_card</code>
                    </li>
                    <li>
                      <code>deactivate_team</code>, with <code>reinstate_team</code>. The team’s
                      members and board access stay gone.
                    </li>
                  </ul>
                ),
              },
              {
                name: 'Cannot be undone',
                text: (
                  <p>
                    <code>delete_list</code>, <code>merge_tags</code>, <code>delete_comment</code>{' '}
                    and <code>delete_board_message</code>.
                  </p>
                ),
              },
              { name: 'Never deleted', text: 'Cards. A finished or unwanted one is resolved.' },
            ]}
          />
          <h3>Older names</h3>
          <p>
            Four tools have clearer names now. The old ones keep working: <code>delete_board</code>{' '}
            (<code>retire_board</code>), <code>delete_team</code> (<code>deactivate_team</code>),{' '}
            <code>change_board_access</code> (<code>set_board_access</code>) and{' '}
            <code>resolve_access_request</code> (<code>answer_access_request</code>).
          </p>
        </section>

        <section id="mentions">
          <h2>Mentions</h2>
          <p>Descriptions, comments and chat mention people, teams and cards with links:</p>
          <ul>
            <li>
              <code>[Name](team:UUID)</code> for a person or a team. A person’s id is the{' '}
              <code>person_id</code> from <code>list_workspace_members</code>; a team’s comes from{' '}
              <code>list_teams</code>.
            </li>
            <li>
              <code>[Card title](card:UUID)</code> for a card. One on another board shows as “Board
              › Card”.
            </li>
          </ul>
          <p>
            Someone who cannot see the board does not get the mention. So the agent should call{' '}
            <code>check_mention_access</code> first, and then give or ask for access, as{' '}
            <code>can_grant</code> and <code>can_request</code> allow.
          </p>
        </section>

        <McpErrorCodes />
      </ContentPage>
      <PublicFooter />
    </>
  );
}
