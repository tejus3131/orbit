// Direct messages and channels: what the screens ask the server. Every call
// runs under the person's own rights; the database decides who may read,
// write or manage (ADR-0054).
import { createSupabaseRequestClient } from '../../server/supabase';
import { pushNotifications, type WithheldMentions } from '../../server/notify';
import type { BoardMessageRow } from '../boards/chat';
import {
  MESSAGE_SELECT,
  messageRow,
  notificationRows,
  type ChatOpResult,
  type MessageRaw,
} from '../boards/comments';
import { assertId, cleanBody, requireUser } from '../boards/helpers';
import type { ChatLevel } from '../chat-prefs';
import { CHAT_PAGE } from '../earlier';
import { orbitFromPostgrest } from '../errors/catalogue';

export type ConversationPerson = {
  person_id: string;
  account_id: string | null;
  name: string;
  photo: string | null;
  /** Still in the workspace. */
  here: boolean;
};

export type Conversation = {
  id: string;
  workspace_id: string;
  kind: 'channel' | 'dm';
  /** Empty for a direct message: it is called after its people. */
  name: string;
  topic: string;
  private: boolean;
  archived: boolean;
  joined: boolean;
  access: 'read' | 'post' | 'manage' | null;
  /** May rename and archive it, and say who is in it: a manager, or an admin
   *  of the workspace where the channel is open. */
  manages: boolean;
  level: ChatLevel | null;
  unread: number;
  /** Somebody named or answered me in it, and I have not looked. */
  named: boolean;
  last_seq: number;
  last_read_seq: number;
  last_at: string | null;
  /** The others in a direct message. */
  people: ConversationPerson[] | null;
};

export type ChannelPerson = {
  person_id: string;
  account_id: string | null;
  name: string;
  photo: string | null;
  access: 'post' | 'manage';
};

type Client = ReturnType<typeof createSupabaseRequestClient>;

async function asked<T>(
  answer: PromiseLike<{ data: T; error: { message?: string; details?: string | null } | null }>,
  otherwise: string,
): Promise<T> {
  const { data, error } = await answer;
  if (error) throw orbitFromPostgrest(error) ?? new Error(otherwise);
  return data;
}

async function signedIn(): Promise<{ db: Client; userId: string }> {
  const db = createSupabaseRequestClient();
  return { db, userId: (await requireUser(db)).id };
}

export async function readConversations(): Promise<Conversation[]> {
  'use server';
  const { db } = await signedIn();
  const rows = await asked(db.rpc('my_conversations'), 'Could not read your conversations');
  return (rows ?? []) as unknown as Conversation[];
}

export async function readMessages(channelId: string, before?: number): Promise<BoardMessageRow[]> {
  'use server';
  const { db } = await signedIn();
  let read = db
    .from('messages')
    .select(MESSAGE_SELECT)
    .eq('channel_id', assertId(channelId, 'conversation id'))
    .order('seq', { ascending: false })
    .limit(CHAT_PAGE);
  if (before) read = read.lt('seq', before);
  const rows = await asked(read, 'Could not read the messages');
  return ((rows ?? []) as unknown as MessageRaw[]).slice().reverse().map(messageRow);
}

/** The messages a live update named. One that is missing is gone. */
export async function readTheseMessages(ids: string[]): Promise<BoardMessageRow[]> {
  'use server';
  const { db } = await signedIn();
  const wanted = ids.slice(0, CHAT_PAGE).map((id) => assertId(id, 'message id'));
  const rows = await asked(
    db.from('messages').select(MESSAGE_SELECT).in('id', wanted),
    'Could not read the messages',
  );
  return ((rows ?? []) as unknown as MessageRaw[]).map(messageRow);
}

export async function sendMessage(
  channelId: string,
  body: string,
  clientOp: string,
  replyTo: string | null,
): Promise<{ id: string; withheld: WithheldMentions }> {
  'use server';
  const { db } = await signedIn();
  const data = (await asked(
    db.rpc('post_message', {
      p_channel_id: assertId(channelId, 'conversation id'),
      p_body: cleanBody(body, 'Message'),
      p_client_op: clientOp ? assertId(clientOp, 'message id') : undefined,
      p_reply_to: replyTo ? assertId(replyTo, 'message id') : undefined,
    }),
    'Could not send the message',
  )) as { id?: string; withheld_mentions?: WithheldMentions } | null;
  if (!data?.id) throw new Error('Could not send the message');
  await pushNotifications(notificationRows(data as unknown as ChatOpResult));
  return { id: data.id, withheld: data.withheld_mentions ?? { users: [], teams: [] } };
}

export async function editMessage(id: string, body: string): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('edit_conversation_message', {
      p_id: assertId(id, 'message id'),
      p_body: cleanBody(body, 'Message'),
    }),
    'Could not save the message',
  );
}

export async function markConversationRead(channelId: string, seq: number): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('read_conversation', {
      p_channel_id: assertId(channelId, 'conversation id'),
      p_seq: seq,
    }),
    'Could not mark it read',
  );
}

export async function setConversationLevel(
  channelId: string,
  level: ChatLevel | null,
): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('set_conversation_level', {
      p_channel_id: assertId(channelId, 'conversation id'),
      p_level: level as string,
    }),
    'Could not save that',
  );
}

/** The conversation of exactly these people and me, new or not. */
export async function openDirect(workspaceId: string, people: string[]): Promise<string> {
  'use server';
  const { db } = await signedIn();
  return (await asked(
    db.rpc('open_dm', {
      p_workspace_id: assertId(workspaceId, 'workspace id'),
      p_people: people.slice(0, 20).map((id) => assertId(id, 'person')),
    }),
    'Could not open the conversation',
  )) as string;
}

export async function createChannel(
  workspaceId: string,
  channel: { name: string; topic: string; private: boolean; people: string[] },
): Promise<string> {
  'use server';
  const { db } = await signedIn();
  return (await asked(
    db.rpc('create_channel', {
      p_workspace_id: assertId(workspaceId, 'workspace id'),
      p_name: channel.name,
      p_private: channel.private,
      p_topic: channel.topic,
      p_people: channel.people.map((id) => assertId(id, 'person')),
    }),
    'Could not create the channel',
  )) as string;
}

export async function changeChannel(
  channelId: string,
  change: { name?: string; topic?: string; archived?: boolean },
): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('update_channel', {
      p_channel_id: assertId(channelId, 'channel id'),
      p_name: change.name,
      p_topic: change.topic,
      p_archived: change.archived,
    }),
    'Could not change the channel',
  );
}

export async function joinChannel(channelId: string): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('join_channel', { p_channel_id: assertId(channelId, 'channel id') }),
    'Could not join the channel',
  );
}

export async function leaveChannel(channelId: string): Promise<void> {
  'use server';
  const { db, userId } = await signedIn();
  const mine = (await asked(
    db
      .from('channel_access')
      .select('team_id, person:teams!channel_access_team_id_fkey!inner(account_id)')
      .eq('channel_id', assertId(channelId, 'channel id'))
      .eq('person.account_id', userId)
      .maybeSingle(),
    'Could not leave the channel',
  )) as { team_id: string } | null;
  if (mine) await setChannelPerson(channelId, mine.team_id, null);
}

/** `null` takes the person out. */
export async function setChannelPerson(
  channelId: string,
  personId: string,
  access: 'post' | 'manage' | null,
): Promise<void> {
  'use server';
  const { db } = await signedIn();
  await asked(
    db.rpc('set_channel_person', {
      p_channel_id: assertId(channelId, 'channel id'),
      p_person: assertId(personId, 'person'),
      p_access: access as string,
    }),
    'Could not change who is in the channel',
  );
}

export async function readChannelPeople(channelId: string): Promise<ChannelPerson[]> {
  'use server';
  const { db } = await signedIn();
  const rows = (await asked(
    db
      .from('channel_access')
      .select(
        'access, person:teams!channel_access_team_id_fkey(id, name, photo, account_id, account:accounts!teams_account_id_fkey(display_name, avatar_url))',
      )
      .eq('channel_id', assertId(channelId, 'channel id')),
    'Could not read who is in the channel',
  )) as unknown as {
    access: 'post' | 'manage';
    person: {
      id: string;
      name: string;
      photo: string | null;
      account_id: string | null;
      account: { display_name: string | null; avatar_url: string | null } | null;
    } | null;
  }[];
  return rows
    .flatMap(({ access, person }) =>
      person
        ? [
            {
              person_id: person.id,
              account_id: person.account_id,
              name: person.account?.display_name ?? person.name,
              photo: person.account?.avatar_url ?? person.photo,
              access,
            },
          ]
        : [],
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}
