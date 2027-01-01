// The left pane's channels and direct messages of one workspace.
import { For, Show } from 'solid-js';

import type { Conversation } from '../../lib/conversations/api';
import { openConversationDialog } from '../../lib/conversations/dialogs';
import {
  calls,
  channelsOf,
  conversationName,
  conversations,
  directsOf,
} from '../../lib/conversations/store';
import { channelsPath, conversationPath } from '../../lib/nav/addresses';
import { useOffline } from '../../lib/use-offline';
import { NavItem } from '../frame/NavItem';
import { IconButton } from '../ui/Button';
import { conversationItems } from './actions';
import { ConversationMark } from './ConversationMark';

export function ConversationNav(props: { of: Conversation }) {
  const quiet = () => props.of.level === 'none';
  return (
    <NavItem
      href={conversationPath(props.of.id, props.of.workspace_id)}
      lead={<ConversationMark of={props.of} />}
      label={conversationName(props.of)}
      count={calls(props.of) ? props.of.unread : 0}
      fresh={props.of.unread > 0 && !quiet()}
      menu={() => conversationItems(props.of)}
    />
  );
}

function Heading(props: { title: string; add: string; onAdd: () => void }) {
  const offline = useOffline();
  return (
    <div class="flex items-end justify-between gap-orb-2 pt-orb-3">
      <p class="px-orb-2 pb-orb-1 text-orb-xs font-medium text-orb-text-3">{props.title}</p>
      <IconButton
        size="sm"
        icon="plus"
        label={props.add}
        title={offline() ? 'Needs a connection' : props.add}
        disabled={offline()}
        onClick={() => props.onAdd()}
      />
    </div>
  );
}

export default function ConversationLists(props: { workspaceId: string }) {
  const channels = () =>
    channelsOf(conversations() ?? [], props.workspaceId).filter(
      (one) => one.joined && !one.archived,
    );
  /** Open ones I could join. */
  const more = () =>
    channelsOf(conversations() ?? [], props.workspaceId).some((one) => !one.joined);
  const directs = () => directsOf(conversations() ?? [], props.workspaceId);
  return (
    <>
      <Heading
        title="Channels"
        add="New channel"
        onAdd={() => openConversationDialog({ kind: 'channel', workspaceId: props.workspaceId })}
      />
      <ul aria-label="Channels">
        <For each={channels()} keyed={(one) => one.id}>
          {(one) => <ConversationNav of={one()} />}
        </For>
        <Show when={more() || channels().length > 0}>
          <NavItem
            href={channelsPath(props.workspaceId)}
            icon="magnifying-glass"
            label="Browse channels"
          />
        </Show>
      </ul>
      <Heading
        title="Direct messages"
        add="New message"
        onAdd={() => openConversationDialog({ kind: 'direct', workspaceId: props.workspaceId })}
      />
      <ul aria-label="Direct messages">
        <For each={directs()} keyed={(one) => one.id}>
          {(one) => <ConversationNav of={one()} />}
        </For>
      </ul>
    </>
  );
}
