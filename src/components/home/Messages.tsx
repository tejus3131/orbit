// Home's direct messages, of every workspace: the newest first, each with what
// is unread.
import { For, Show } from 'solid-js';

import { openConversationDialog } from '../../lib/conversations/dialogs';
import { calls, conversationName, conversations, directsOf } from '../../lib/conversations/store';
import { conversationPath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import type { MyWorkspace } from '../../lib/workspaces';
import { conversationItems } from '../conversations/actions';
import { ConversationMark } from '../conversations/ConversationMark';
import { IconButton } from '../ui/Button';
import { menusOfButtons } from '../ui/Popover';
import { FOCUS } from '../ui/styles';
import { Block, LIST, ROW } from './Block';

const MOST = 6;

export default function Messages(props: { workspaces: MyWorkspace[] }) {
  const offline = useOffline();
  const all = () => directsOf(conversations() ?? [], null).slice(0, MOST);
  const where = (id: string) =>
    props.workspaces.length > 1 ? props.workspaces.find((one) => one.id === id)?.name : undefined;
  return (
    <Block
      title="Direct messages"
      actions={
        <IconButton
          size="sm"
          icon="plus"
          label="New message"
          title={offline() ? 'Needs a connection' : 'New message'}
          disabled={offline()}
          onClick={() =>
            openConversationDialog({
              kind: 'direct',
              workspaceId: props.workspaces[0]!.id,
              choose: true,
            })
          }
        />
      }
    >
      <Show
        when={all().length > 0}
        fallback={
          <p class={`${LIST} px-orb-4 py-orb-3 text-orb-md text-orb-text-2`}>No messages yet.</p>
        }
      >
        <ul aria-label="Direct messages" class={LIST}>
          <For each={all()} keyed={(one) => one.id}>
            {(one) => (
              <li ref={(el) => void menusOfButtons.set(el, () => conversationItems(one()))}>
                <a href={conversationPath(one().id, one().workspace_id)} class={[ROW, FOCUS]}>
                  <ConversationMark of={one()} />
                  <span class="min-w-0 flex-1">
                    <span class={['block truncate', { 'font-semibold': one().unread > 0 }]}>
                      {conversationName(one())}
                    </span>
                    <Show when={where(one().workspace_id)}>
                      {(name) => (
                        <span class="block truncate text-orb-sm text-orb-text-2">{name()}</span>
                      )}
                    </Show>
                  </span>
                  <Show when={calls(one()) && one().unread > 0}>
                    <span class="rounded-orb-full bg-orb-accent px-1.5 text-orb-xs font-medium text-orb-on-accent tabular-nums">
                      {one().unread}
                      <span class="sr-only"> unread</span>
                    </span>
                  </Show>
                </a>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Block>
  );
}
