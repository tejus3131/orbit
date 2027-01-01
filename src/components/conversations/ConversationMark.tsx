// What stands before a conversation's name: a hash or a lock for a channel, the
// person's picture for a direct message, a count when they are several.
import { Show } from 'solid-js';

import type { Conversation } from '../../lib/conversations/api';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

export function ConversationMark(props: { of: Conversation; size?: 20 | 24 }) {
  const people = () => props.of.people ?? [];
  return (
    <Show
      when={props.of.kind === 'dm'}
      fallback={<Icon name={props.of.private ? 'lock' : 'hash'} />}
    >
      <Show
        when={people().length > 1}
        fallback={
          <Avatar
            name={people()[0]?.name ?? 'You'}
            src={people()[0]?.photo ?? undefined}
            size={props.size ?? 20}
          />
        }
      >
        <span
          aria-hidden="true"
          class={[
            'inline-flex shrink-0 items-center justify-center rounded-orb-full bg-orb-bg-2 text-orb-xs font-medium text-orb-text-2',
            props.size === 24 ? 'size-6' : 'size-5',
          ]}
        >
          {people().length}
        </span>
      </Show>
    </Show>
  );
}
