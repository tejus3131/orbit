// What can be done to a conversation: the same list in its page's menu and on a
// right-click of its row.
import { errorMessage } from '../../lib/error-message';
import { askFirst } from '../../lib/confirm';
import type { ChatLevel } from '../../lib/chat-prefs';
import {
  changeChannel,
  joinChannel,
  leaveChannel,
  setConversationLevel,
  type Conversation,
} from '../../lib/conversations/api';
import { openConversationDialog } from '../../lib/conversations/dialogs';
import { refreshConversations, sawUpTo } from '../../lib/conversations/store';
import { showToast } from '../../lib/toasts';
import type { MenuItem } from '../ui/Popover';
import { refusedOffline } from '../OfflineToast';

const LEVELS: { value: ChatLevel; label: string; hint: string }[] = [
  { value: 'all', label: 'Every message', hint: 'Also on your phone and desktop' },
  { value: 'mentions_team', label: 'When I am named', hint: 'Or answered, or with @all' },
  { value: 'none', label: 'Nothing', hint: 'It stays quiet' },
];

/** Does it, then reads the list again. False when it was refused. */
export async function change(run: () => Promise<unknown>, otherwise: string): Promise<boolean> {
  if (refusedOffline()) return false;
  try {
    await run();
  } catch (error) {
    showToast({ message: errorMessage(error, otherwise), tone: 'danger' });
    return false;
  }
  await refreshConversations().catch(() => {});
  return true;
}

export const levelItems = (one: Conversation): MenuItem[] => {
  const now = one.level ?? (one.kind === 'dm' ? 'all' : 'mentions_team');
  return LEVELS.map(({ value, label, hint }) => ({
    label,
    hint,
    // An older choice, "only direct mentions", is the middle one here.
    checked: value === (now === 'direct' ? 'mentions_team' : now),
    onSelect: () =>
      void change(() => setConversationLevel(one.id, value), 'Could not save that. Try again.'),
  }));
};

export const join = (one: Conversation) =>
  change(() => joinChannel(one.id), `Could not join #${one.name}. Try again.`);

export function conversationItems(one: Conversation): MenuItem[] {
  const items: (MenuItem | false)[] = [
    one.unread > 0 && { label: 'Mark as read', onSelect: () => sawUpTo(one.id, one.last_seq) },
    one.kind === 'dm' && {
      label: 'Add people…',
      hint: 'Starts a new conversation',
      onSelect: () =>
        openConversationDialog({
          kind: 'direct',
          workspaceId: one.workspace_id,
          with: (one.people ?? []).map((person) => person.person_id),
        }),
    },
    one.kind === 'channel' &&
      !one.joined &&
      !one.archived && { label: 'Join channel', onSelect: () => void join(one) },
    one.kind === 'channel' && {
      label: 'People',
      onSelect: () => openConversationDialog({ kind: 'people', id: one.id }),
    },
    one.manages &&
      !one.archived && {
        label: 'Name and topic',
        onSelect: () => openConversationDialog({ kind: 'details', id: one.id }),
      },
    one.kind === 'channel' &&
      one.joined && {
        label: 'Leave channel…',
        onSelect: () =>
          askFirst({
            title: `Leave #${one.name}?`,
            body: one.private
              ? 'You no longer see it, and only its managers can bring you back.'
              : 'You are no longer told about it.',
            note: one.private ? undefined : 'You can join again whenever you like.',
            action: 'Leave channel',
            run: async () => {
              await leaveChannel(one.id);
              await refreshConversations().catch(() => {});
            },
          }),
      },
    one.manages &&
      (one.archived
        ? {
            label: 'Bring back',
            onSelect: () =>
              void change(
                () => changeChannel(one.id, { archived: false }),
                'Could not bring it back. Try again.',
              ),
          }
        : {
            label: 'Archive channel…',
            danger: true,
            onSelect: () =>
              askFirst({
                title: `Archive #${one.name}?`,
                body: 'It can still be read, but nobody can write in it.',
                note: 'You can bring it back.',
                action: 'Archive channel',
                run: async () => {
                  await changeChannel(one.id, { archived: true });
                  await refreshConversations().catch(() => {});
                },
              }),
          }),
  ];
  return items.filter((item) => item !== false);
}
