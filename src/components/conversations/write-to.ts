// "Message" beside a person's name: opens the conversation with them, new or
// not. Their page and their hover card do the same.
import { openDirect } from '../../lib/conversations/api';
import { refreshConversations } from '../../lib/conversations/store';
import { errorMessage } from '../../lib/error-message';
import { conversationPath } from '../../lib/nav/addresses';
import { showToast } from '../../lib/toasts';
import { refusedOffline } from '../OfflineToast';

export async function writeTo(
  personId: string,
  workspaceId: string,
  navigate: (to: string) => void,
): Promise<void> {
  if (refusedOffline()) return;
  try {
    const id = await openDirect(workspaceId, [personId]);
    await refreshConversations().catch(() => {});
    navigate(conversationPath(id, workspaceId));
  } catch (error) {
    showToast({
      message: errorMessage(error, 'Could not open the conversation.'),
      tone: 'danger',
    });
  }
}
