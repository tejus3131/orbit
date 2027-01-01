// Live updates of conversations. A notice says which conversation changed and
// which message, never what it says: what may be read is asked for afterwards.
import { createRtTransport, type RtScope } from '../rt/connection';
import { refreshConversations, tellConversation, tellEveryConversation } from './store';

/** A busy channel is one read of the list, not one a message. */
const QUIET_MS = 400;

export function watchConversations(options: {
  meId: () => string | null;
  workspaceIds: () => readonly string[];
}): { sync: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let away = false;
  const refresh = () => {
    timer ??= setTimeout(() => {
      timer = null;
      void refreshConversations().catch(() => {});
    }, QUIET_MS);
  };
  const transport = createRtTransport({
    // My own topic for direct messages and private channels, a workspace's
    // for its open ones.
    enabled: (scope) =>
      scope.kind === 'user'
        ? scope.id === options.meId()
        : scope.kind === 'workspace' && options.workspaceIds().includes(scope.id),
    onFoldEvents: () => {},
    // The topics tell of boards and people too: those are read by others.
    onNotices: () => {},
    onRows: (rows) => {
      for (const { entity, id, row, op } of rows) {
        if (entity !== 'conversation') continue;
        const messageId = row?.message_id;
        if (typeof messageId === 'string') tellConversation(id, messageId);
        // Who is in it or what it is called.
        else if (op === 'insert') tellConversation(id, null);
        refresh();
      }
    },
    onStatus: (_scope, status) => {
      if (status !== 'connected') away = true;
      else if (away) {
        away = false;
        refresh();
        tellEveryConversation();
      }
    },
  });
  const held = new Map<string, RtScope>();
  return {
    sync: () => {
      const me = options.meId();
      const wanted = new Map<string, RtScope>();
      if (me) wanted.set(`user:${me}`, { kind: 'user', id: me });
      for (const id of options.workspaceIds()) wanted.set(id, { kind: 'workspace', id });
      for (const [key, scope] of held) {
        if (wanted.has(key)) continue;
        held.delete(key);
        transport.release(scope);
      }
      for (const [key, scope] of wanted) {
        if (held.has(key)) continue;
        held.set(key, scope);
        transport.acquire(scope);
      }
    },
    stop: () => {
      if (timer) clearTimeout(timer);
      transport.dispose();
      held.clear();
    },
  };
}
