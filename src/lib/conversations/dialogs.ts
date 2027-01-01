// Which dialog about a conversation is open. Asked for from the left pane, the
// commands and the pages; drawn once, by ConversationsHost.
import { createSignal } from 'solid-js';

export type ConversationDialog =
  | { kind: 'direct'; workspaceId: string; with?: string[]; choose?: boolean }
  | { kind: 'channel'; workspaceId: string }
  | { kind: 'people'; id: string }
  | { kind: 'details'; id: string };

const [conversationDialog, setConversationDialog] = createSignal<ConversationDialog | null>(null, {
  ownedWrite: true,
});
export { conversationDialog };
export const openConversationDialog = (dialog: ConversationDialog) =>
  setConversationDialog(() => dialog);
export const closeConversationDialog = () => setConversationDialog(null);
