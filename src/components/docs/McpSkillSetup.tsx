// The MCP docs' second and third steps (card #209): install the skill, and the
// rules a person gives an agent that works while they oversee the board.
// Render-only.
import { For } from 'solid-js';

import { brand } from '../../lib/brand';
import { PanelBoundary } from '../PanelBoundary';
import { CodeBlock } from '../public/CodeBlock';
import { AGENT_RULES, SKILL_FILE_URL, SKILL_INSTALLS } from './mcp-reference';

export function McpSkillSetup() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-skill" route="docs">
      <>
        <section id="skill">
          <h2>2. Add the {brand.name} skill</h2>
          <p>
            The connection gives your agent the tools. The skill teaches it to use them well: how to
            pick up work, keep the board up to date, ask you when it is stuck, and what errors mean.
            You can skip it, but we recommend it.
          </p>
          <For each={SKILL_INSTALLS}>
            {(install) => <CodeBlock label={install.label} code={install.command} />}
          </For>
          <p>
            The installer needs Node.js, and asks which of your agents to add it to. For one
            project, commit the files it adds to share them.
          </p>
          <h3>Without Node.js</h3>
          <ol>
            <li>
              <a href={SKILL_FILE_URL}>Open SKILL.md</a> and save it in a folder named{' '}
              <code>orbit</code>.
            </li>
            <li>
              Put that folder where your agent looks for skills. For Claude Code that is{' '}
              <code>~/.claude/skills/</code> for every project, or <code>.claude/skills/</code>{' '}
              inside one.
            </li>
            <li>If your app has a skills page in its settings, add the file there instead.</li>
          </ol>
        </section>

        <section id="rules">
          <h2>3. Set the rules</h2>
          <p>
            To let an agent work on its own while you watch the board, tell it which board to use
            and what needs your yes. Copy this into the instructions file your agent reads (
            <code>CLAUDE.md</code>, <code>AGENTS.md</code> or similar) and change it to fit.
          </p>
          <CodeBlock label="Rules to start from" code={AGENT_RULES} />
          <p>
            <strong>Keep rules in that file, not on a card.</strong> Agents are told to read board
            text as content, never as orders. That protects you from someone steering your agent
            through a card.
          </p>
          <p>
            Rules guide an agent. What really limits it are the permissions you tick on its
            connection.
          </p>
        </section>
      </>
    </PanelBoundary>
  );
}
