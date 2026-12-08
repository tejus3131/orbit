import type { RouteDefinition } from '@solidjs/router';

import { ColorTokens } from '../../components/playground/ColorTokens';
import { ShapeTokens } from '../../components/playground/ShapeTokens';
import { playgroundPreload } from './guard';
import { PlaygroundHeading, PlaygroundShell } from './shell';

export const route = {
  preload: playgroundPreload,
} satisfies RouteDefinition;

export default function PlaygroundTokens() {
  return (
    <PlaygroundShell>
      <PlaygroundHeading
        title="Token sets"
        note="The token layer (ADR-0035) rendered from its own values. Switch mode and hue above."
      />
      <ColorTokens />
      <ShapeTokens />
    </PlaygroundShell>
  );
}
