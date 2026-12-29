// The workspace's colour, and your own for it (ADR-0035).
import { Show, createMemo } from 'solid-js';

import { errorMessage } from '../../lib/error-message';
import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import {
  chooseColour,
  defaultHue,
  myHue,
  previewColour,
  type ColourKind,
} from '../../lib/workspace-colour';
import { getMyWorkspaces } from '../../lib/workspaces';
import { Button } from '../ui/Button';
import { ColorPicker, Swatch } from '../ui/ColorPicker';
import { SettingsSection } from './SettingsSection';

export function WorkspaceColours(props: { workspaceId: string; isOwner: boolean }) {
  const offline = useOffline();
  const workspaces = createMemo(() => getMyWorkspaces());
  const workspace = () => workspaces().find((w) => w.id === props.workspaceId);
  const reason = () => (offline() ? 'You’re offline. Change it when you’re back.' : undefined);
  const keep = async (kind: ColourKind, hue: number | null) => {
    try {
      await chooseColour(props.workspaceId, kind, hue);
    } catch (cause) {
      showToast({ message: errorMessage(cause, 'Could not save that colour'), tone: 'danger' });
    }
  };

  return (
    <Show when={workspace()}>
      {(ws) => (
        <>
          <SettingsSection
            title="Default colour"
            hint={
              props.isOwner
                ? 'Everyone here sees it, unless they pick their own below.'
                : 'Only owners can change this.'
            }
          >
            <Show when={props.isOwner} fallback={<Swatch hue={defaultHue(ws())} />}>
              <ColorPicker
                label="Default colour"
                labelHidden
                value={defaultHue(ws())}
                onChange={(hue) => previewColour(props.workspaceId, 'default', hue)}
                onCommit={(hue) => void keep('default', hue)}
                disabledReason={reason()}
              />
            </Show>
          </SettingsSection>
          <SettingsSection
            title="Your colour here"
            hint={
              myHue(ws()) === null
                ? 'You follow the default. Pick one to change it for yourself.'
                : 'Only you see it, on all your devices.'
            }
          >
            <ColorPicker
              label="Your colour here"
              labelHidden
              value={myHue(ws()) ?? defaultHue(ws())}
              onChange={(hue) => previewColour(props.workspaceId, 'mine', hue)}
              onCommit={(hue) => void keep('mine', hue)}
              disabledReason={reason()}
            />
            <Show when={myHue(ws()) !== null}>
              <div class="mt-orb-3">
                <Button
                  variant="secondary"
                  disabled={offline()}
                  onClick={() => void keep('mine', null)}
                >
                  Use the default
                </Button>
              </div>
            </Show>
          </SettingsSection>
        </>
      )}
    </Show>
  );
}
