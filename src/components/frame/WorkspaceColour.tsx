// Puts the colour of the workspace you are looking at on the page. A style
// rule, not a script: the server sends it with the page, and leaving the
// workspace takes it away.
import { Show, createEffect } from 'solid-js';

import { clearAccent, themeVars } from '../../lib/accent';
import { hueOf, rememberColour } from '../../lib/workspace-colour';
import type { MyWorkspace } from '../../lib/workspaces';

const rule = (hue: number) =>
  `:root:root{${Object.entries(themeVars(hue))
    .map(([name, value]) => `${name}:${value}`)
    .join(';')}}`;

export function WorkspaceColour(props: { workspace: MyWorkspace | null }) {
  createEffect(
    () => (props.workspace ? ([props.workspace.id, hueOf(props.workspace)] as const) : null),
    (shown) => {
      if (shown) rememberColour(...shown);
      // The colour from before the first paint has done its work.
      const root = document.documentElement;
      if (!root.hasAttribute('data-early-colour')) return;
      root.removeAttribute('data-early-colour');
      clearAccent(root);
    },
  );
  return (
    <Show when={props.workspace}>
      {/* Numbers from lib/accent only, never text someone typed. */}
      {/* eslint-disable-next-line solid/no-innerhtml */}
      {(workspace) => <style innerHTML={rule(hueOf(workspace()))} />}
    </Show>
  );
}
