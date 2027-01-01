// Keeps the list of conversations live and draws their dialogs. Once, by the
// frame, in its own file.
import { Show, createEffect, lazy, onCleanup } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { closeConversationDialog, conversationDialog } from '../../lib/conversations/dialogs';
import { watchConversations } from '../../lib/conversations/live';
import {
  forgetConversations,
  refreshConversations,
  startConversations,
  tellEveryConversation,
} from '../../lib/conversations/store';
import type { MyWorkspace } from '../../lib/workspaces';
import { useOffline } from '../../lib/use-offline';
import { LazyPanel } from '../LazyPanel';

const Dialogs = lazy(() => import('./Dialogs'));

/** A device that slept has missed what was said. */
const STALE_MS = 60_000;

export default function ConversationsHost(props: {
  me: () => MeProfile | null;
  workspaces: () => MyWorkspace[];
}) {
  const offline = useOffline();
  const meId = () => props.me()?.id ?? null;
  const ids = () => props.workspaces().map((workspace) => workspace.id);
  let known: { me: string | null; ids: string[] } = { me: null, ids: [] };
  const watch = watchConversations({ meId: () => known.me, workspaceIds: () => known.ids });

  createEffect(
    () => [meId(), offline()] as const,
    ([id, away], before) => {
      if (!id) return forgetConversations();
      if (before?.[0] !== id) void startConversations();
      else if (!away) void refreshConversations().catch(() => {});
    },
  );
  createEffect(
    () => [meId(), ids().join()] as const,
    ([me, joined], before) => {
      known = { me, ids: joined ? joined.split(',') : [] };
      watch.sync();
      // Joining or leaving a workspace changes the list as well.
      if (before && before[1] !== joined) void refreshConversations().catch(() => {});
    },
  );
  createEffect(
    () => null,
    () => {
      let hidden = 0;
      const look = () => {
        if (document.visibilityState !== 'visible') hidden = Date.now();
        else if (hidden && Date.now() - hidden > STALE_MS) {
          void refreshConversations().catch(() => {});
          tellEveryConversation();
        }
      };
      document.addEventListener('visibilitychange', look);
      return () => document.removeEventListener('visibilitychange', look);
    },
  );
  onCleanup(() => {
    watch.stop();
    forgetConversations();
  });

  return (
    <Show when={conversationDialog()}>
      {(dialog) => (
        <LazyPanel
          name="conversation-dialog"
          route="app"
          what="this"
          onFail={closeConversationDialog}
        >
          <Dialogs dialog={dialog()} />
        </LazyPanel>
      )}
    </Show>
  );
}
