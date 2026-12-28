// Appearance's way to the colours: they belong to a workspace, so they are
// changed in its settings.
import { For, Show, createMemo } from 'solid-js';

import { settingsPath } from '../../lib/nav/addresses';
import { hueOf } from '../../lib/workspace-colour';
import { getMyWorkspaces } from '../../lib/workspaces';
import { Swatch } from '../ui/ColorPicker';
import { FOCUS } from '../ui/styles';
import { Section } from './Section';

export function WorkspaceColoursSection() {
  const workspaces = createMemo(() => getMyWorkspaces());
  return (
    <Show when={workspaces().length > 0}>
      <Section title="Workspace colours">
        <p class="mb-orb-3 text-orb-text-2">
          Each workspace has its own colour, and you can pick another one for yourself.
        </p>
        <ul class="flex flex-col gap-orb-1">
          <For each={workspaces()}>
            {(workspace) => (
              <li>
                <a
                  href={settingsPath(workspace.id)}
                  class={`-mx-orb-2 flex min-h-9 items-center gap-orb-3 rounded-orb-sm px-orb-2 hover:bg-orb-bg-2 pointer-coarse:min-h-11 ${FOCUS}`}
                >
                  <span class="min-w-0 flex-1 truncate">{workspace.name}</span>
                  <Swatch hue={hueOf(workspace)} />
                </a>
              </li>
            )}
          </For>
        </ul>
      </Section>
    </Show>
  );
}
