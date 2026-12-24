// The MCP docs route's section 3 (card #209): install the Orbit skill for
// every project, one project or by hand, and the rules a person gives an
// agent that works while they oversee the board. Render-only.
import { For } from 'solid-js';
import { PanelBoundary } from '../PanelBoundary';
import { brand } from '../../lib/brand';
import { AGENT_RULES, SKILL_FILE_URL, SKILL_INSTALLS } from './mcp-reference';

const LABEL = 'mt-3 text-xs font-medium text-neutral-500 dark:text-neutral-400';
const BLOCK =
  'mt-1 overflow-x-auto rounded-xl bg-neutral-950 p-4 text-xs leading-relaxed text-neutral-100';
const TEXT = 'mt-2 text-sm text-neutral-600 dark:text-neutral-300';

export function McpSkillSetup() {
  // L5 rule 7 (card #118): the section sits in its own panel boundary.
  return (
    <PanelBoundary name="mcp-skill" route="docs">
      <>
        <h2 id="skill" class="mt-8 scroll-mt-20 text-lg font-semibold tracking-tight">
          3. Add the {brand.name} skill (recommended)
        </h2>
        <p class={TEXT}>
          The connection gives your agent the tools. The skill teaches it to use them well: how to
          pick up work, keep the board up to date, ask you when it is stuck, and what errors mean.
          Install it where you want it. The installer asks which of your agents to add it to.
        </p>
        <For each={SKILL_INSTALLS}>
          {(install) => (
            <>
              <p class={LABEL}>{install.label}</p>
              <pre class={BLOCK}>
                <code>{install.command}</code>
              </pre>
            </>
          )}
        </For>
        <p class={TEXT}>
          The installer needs Node.js. Without it,{' '}
          <a
            href={SKILL_FILE_URL}
            class="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
          >
            open SKILL.md
          </a>
          , save it in a folder named <code>orbit</code>, and put that folder where your agent looks
          for skills. For Claude Code that is <code>~/.claude/skills/</code> for every project, or{' '}
          <code>.claude/skills/</code> inside one project. In an app with a skills page in its
          settings, add the file there.
        </p>

        <h2 id="rules" class="mt-8 scroll-mt-20 text-lg font-semibold tracking-tight">
          4. Set the rules, then oversee the work
        </h2>
        <p class={TEXT}>
          To let an agent work on its own while you watch the board, tell it which board and what
          needs your yes. Copy this into the instructions file your agent reads (
          <code>CLAUDE.md</code>, <code>AGENTS.md</code> or similar) and change it to fit. Like the
          skill, it can be for one project or for all of them.
        </p>
        <pre class={BLOCK}>
          <code>{AGENT_RULES}</code>
        </pre>
        <p class={TEXT}>
          Keep rules in that file, not on a card. Agents are told to read board text as content and
          never as orders, which protects you from someone steering your agent through a card. Rules
          guide an agent; the permissions you tick on its connection are what actually limit it.
        </p>
      </>
    </PanelBoundary>
  );
}
