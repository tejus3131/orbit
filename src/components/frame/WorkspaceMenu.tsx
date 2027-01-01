// The top of the left pane: the workspace you are in. Its menu has what belongs
// to it, then the other workspaces, then a new one (ADR-0060).
import { useNavigate } from '@solidjs/router';
import { Show, createSignal, lazy } from 'solid-js';

import { peoplePath, settingsPath, tagsPath, workspacePath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import type { MyWorkspace } from '../../lib/workspaces';
import { LazyPanel } from '../LazyPanel';
import { Icon } from '../ui/Icon';
import { Menu, type MenuItem } from '../ui/Popover';
import { WorkspaceMark } from './WorkspaceMark';
import { useWorkspaceNews } from './workspace-news';

const NewWorkspace = lazy(() => import('./NewWorkspace'));

export function WorkspaceMenu(props: { current: MyWorkspace; workspaces: () => MyWorkspace[] }) {
  const navigate = useNavigate();
  const offline = useOffline();
  const asks = useWorkspaceNews();
  const [creating, setCreating] = createSignal(false);
  const others = () => props.workspaces().filter((one) => one.id !== props.current.id);
  const link = (label: string, href: string): MenuItem => ({
    label,
    href,
    onSelect: () => navigate(href),
  });
  const items = (): MenuItem[] => [
    { ...link('People', peoplePath(props.current.id)), icon: 'users' },
    { ...link('Tags', tagsPath(props.current.id)), icon: 'tag' },
    { ...link('Settings', settingsPath(props.current.id)), icon: 'gear' },
    ...others().map((one, index) => ({
      ...link(one.name, workspacePath(one.id)),
      apart: index === 0,
      fresh: asks(one.id),
      lead: () => <WorkspaceMark name={one.name} />,
    })),
    {
      label: 'New workspace',
      icon: 'plus',
      apart: true,
      disabled: offline(),
      hint: offline() ? 'Needs a connection' : undefined,
      onSelect: () => setCreating(true),
    },
  ];
  return (
    <div class="min-w-0 flex-1" data-menu-row>
      <Menu
        variant="ghost"
        wide
        items={items()}
        button={
          <>
            <WorkspaceMark name={props.current.name} />
            <span class="min-w-0 truncate text-orb-md font-semibold text-orb-text">
              {props.current.name}
            </span>
            <span class="sr-only">, workspace menu</span>
            <Icon name="caret-down" />
            <Show when={others().some((one) => asks(one.id))}>
              <span class="ml-auto size-2 shrink-0 rounded-orb-full bg-orb-accent-strong">
                <span class="sr-only">, something new in another workspace</span>
              </span>
            </Show>
          </>
        }
      />
      <Show when={creating()}>
        <LazyPanel name="new-workspace" route="app" what="this" onFail={() => setCreating(false)}>
          <NewWorkspace onClose={() => setCreating(false)} />
        </LazyPanel>
      </Show>
    </div>
  );
}
