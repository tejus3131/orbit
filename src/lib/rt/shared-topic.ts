// One live topic, several listeners. The realtime client keeps one channel for
// each topic name: a second listener got the first one's channel, was never told
// that it had joined, and closing either one silenced both. Here each listener
// has its own handle, and the channel goes with the last of them.
import type { RtChannelLike, RtClientLike } from './connection';

type Message = (message: { payload: unknown }) => void;
type Status = (status: string, err?: unknown) => void;
type Listener = { message?: Message; status?: Status };
type Topic = {
  channel: RtChannelLike;
  listeners: Set<Listener>;
  /** Somebody has asked for it to be joined. */
  asked: boolean;
  joined: boolean;
};

const clients = new WeakMap<object, Map<string, Topic>>();
const owners = new WeakMap<RtChannelLike, () => void>();

type Client = Pick<RtClientLike, 'channel' | 'removeChannel'>;

export function openTopic(client: Client, name: string): RtChannelLike {
  let topics = clients.get(client);
  if (!topics) clients.set(client, (topics = new Map()));
  let topic = topics.get(name);
  if (!topic) {
    const fresh: Topic = {
      channel: client.channel(name, { config: { private: true } }),
      listeners: new Set(),
      asked: false,
      joined: false,
    };
    fresh.channel.on('broadcast', { event: '*' }, (message) => {
      for (const listener of [...fresh.listeners]) listener.message?.(message);
    });
    topics.set(name, (topic = fresh));
  }
  const shared = topic;
  const all = topics;
  const mine: Listener = {};
  shared.listeners.add(mine);
  const handle: RtChannelLike = {
    on: (_event, _filter, handler) => {
      mine.message = handler;
    },
    subscribe: (callback) => {
      mine.status = callback;
      if (shared.asked) {
        // Joined before this one came: it is told now.
        if (shared.joined)
          queueMicrotask(() => {
            if (shared.joined && shared.listeners.has(mine)) callback('SUBSCRIBED');
          });
        return;
      }
      shared.asked = true;
      shared.channel.subscribe((status, err) => {
        shared.joined = status === 'SUBSCRIBED';
        for (const listener of [...shared.listeners]) listener.status?.(status, err);
      });
    },
  };
  owners.set(handle, () => {
    if (!shared.listeners.delete(mine) || shared.listeners.size > 0) return;
    if (all.get(name) === shared) all.delete(name);
    void client.removeChannel(shared.channel);
  });
  return handle;
}

export function closeTopic(handle: RtChannelLike): void {
  owners.get(handle)?.();
}
