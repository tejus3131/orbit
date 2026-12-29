// A workspace's colour (ADR-0035): the owner's default, or your own for it. A
// pick shows at once and is saved behind it; the last one wins.
import { revalidate } from '@solidjs/router';
import { createSignal } from 'solid-js';

import { normalizeHue, themeVars } from './accent';
import { saveWorkspaceColour, type MyWorkspace } from './workspaces';

/** `default`: everyone's, the owner's to change. `mine`: only yours; null
 *  follows the default. */
export type ColourKind = 'default' | 'mine';
type Coloured = Pick<MyWorkspace, 'id' | 'colour' | 'my_colour'>;

/** What this page has picked and the server may not have yet. */
const [picks, setPicks] = createSignal<Record<string, number | null>>({}, { ownedWrite: true });
const keyOf = (workspaceId: string, kind: ColourKind) => `${workspaceId}:${kind}`;

export const defaultHue = (workspace: Coloured): number =>
  normalizeHue(picks()[keyOf(workspace.id, 'default')] ?? workspace.colour);
/** Your own, or null when you follow the default. */
export const myHue = (workspace: Coloured): number | null => {
  const pick = picks()[keyOf(workspace.id, 'mine')];
  const hue = pick === undefined ? workspace.my_colour : pick;
  return hue === null || hue === undefined ? null : normalizeHue(hue);
};
export const hueOf = (workspace: Coloured): number => myHue(workspace) ?? defaultHue(workspace);

/** Show a colour without keeping it: the slider is still moving. */
export function previewColour(workspaceId: string, kind: ColourKind, hue: number | null): void {
  setPicks((all) => ({ ...all, [keyOf(workspaceId, kind)]: hue }));
}

const wanted = new Map<string, number | null>();
const saving = new Map<string, Promise<void>>();

/** Keep a colour. Rejects when it could not be saved; the old one is back then. */
export function chooseColour(
  workspaceId: string,
  kind: ColourKind,
  hue: number | null,
): Promise<void> {
  const key = keyOf(workspaceId, kind);
  previewColour(workspaceId, kind, hue);
  wanted.set(key, hue);
  const running = saving.get(key);
  if (running) return running;
  const save = async () => {
    try {
      let sent: number | null | undefined;
      // Picks made during a save: only the last is sent after it.
      while (wanted.get(key) !== sent) {
        sent = wanted.get(key) ?? null;
        await saveWorkspaceColour(workspaceId, kind, sent);
        if (wanted.get(key) === sent) await revalidate('workspaces');
      }
    } finally {
      wanted.delete(key);
      saving.delete(key);
      setPicks(({ [key]: _done, ...others }) => others);
    }
  };
  const done = save();
  saving.set(key, done);
  return done;
}

// ── before the first paint ─────────────────────────────────────────────────
// This device keeps the colours it has shown, by workspace, and the script in
// no-flash-script.ts puts the right one on <html> before anything is drawn.
const KEPT = 'orb-colours';

export function rememberColour(workspaceId: string, hue: number): void {
  try {
    const kept = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(KEPT, JSON.stringify({ ...kept, [workspaceId]: themeVars(hue) }));
  } catch {
    // blocked storage: the colour arrives with the page's data
  }
}
