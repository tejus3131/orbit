// The left pane's channels and direct messages.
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
import { NavItem } from '../frame/NavItem';
import { SectionHead } from '../frame/SectionHead';
import { useBoards } from '../frame/boards-context';
import { conversationItems } from './actions';
import { ConversationMark } from './ConversationMark';

export function ConversationNav(props: { of: Conversation; where?: string }) {
  const quiet = () => props.of.level === 'none';
  return (
    <NavItem
      href={conversationPath(props.of.id, props.of.workspace_id)}
      lead={<ConversationMark of={props.of} />}
      label={conversationName(props.of)}
      count={calls(props.of) ? props.of.unread : 0}
      fresh={props.of.unread > 0 && !quiet()}
      menu={() => conversationItems(props.of)}
    >
      <Show when={props.where}>
        <span class="max-w-20 shrink-0 truncate text-orb-xs text-orb-text-3">{props.where}</span>
      </Show>
    </NavItem>
  );
}

export default function ConversationLists(props: {
  workspaceId: string;
  /** On Home: the direct messages of every workspace, and no channels. */
  everywhere?: boolean;
}) {
  const channels = () =>
    channelsOf(conversations() ?? [], props.workspaceId).filter(
      (one) => one.joined && !one.archived,
    );
  /** Open ones I could join. */
  const more = () =>
    channelsOf(conversations() ?? [], props.workspaceId).some((one) => !one.joined);
  const directs = () =>
    directsOf(conversations() ?? [], props.everywhere ? null : props.workspaceId);
  const boards = useBoards();
  /** Which workspace it is in, where that is not clear. */
  const where = (one: Conversation) => {
    const all = boards()?.workspaces() ?? [];
    return props.everywhere && all.length > 1
      ? all.find((workspace) => workspace.id === one.workspace_id)?.name
      : undefined;
  };
  return (
    <>
      <Show when={!props.everywhere}>
        <SectionHead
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
      </Show>
      <SectionHead
        title="Direct messages"
        add="New message"
        onAdd={() =>
          openConversationDialog({
            kind: 'direct',
            workspaceId: props.workspaceId,
            choose: props.everywhere,
          })
        }
      />
      <ul aria-label="Direct messages">
        <For each={directs()} keyed={(one) => one.id}>
          {(one) => <ConversationNav of={one()} where={where(one())} />}
        </For>
      </ul>
    </>
  );
}
