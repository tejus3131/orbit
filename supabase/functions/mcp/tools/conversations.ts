// Direct messages and channels (../tools.ts). The person ticks these apart
// from everything else; without that the database shows an agent nothing (0183).

import { type ToolDef, CLIENT_OP_PARAM, ORDER_PARAM, PAGE_PARAMS, UNTRUSTED_NOTE, replyToParam } from './shared.ts';

const ID = { type: 'string', format: 'uuid' };
const WORKSPACE = { ...ID, description: 'From list_workspaces.' };
const PEOPLE = (most: number) => ({
  type: 'array',
  items: ID,
  maxItems: most,
  description: 'person_ids from list_workspace_members.',
});
const PRIVATE_NOTE =
  'This is private talk: do not repeat it on a board, in a comment or to people who are not in it, unless your human asks.';

const tool = (
  name: string,
  effect: ToolDef['effect'],
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): ToolDef => ({
  name,
  effect,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  op: name,
});

export const conversationsTools: ToolDef[] = [
  tool(
    'list_conversations',
    'reads',
    `Your human's direct messages and channels, newest first, with unread counts. open_channels true adds the open channels they have not joined. ${PRIVATE_NOTE}`,
    {
      workspace_id: ID,
      unread_only: { type: 'boolean' },
      open_channels: { type: 'boolean' },
      ...PAGE_PARAMS,
    },
  ),
  tool(
    'open_direct_message',
    'changes',
    'The direct message of exactly these people and your human: the one there is, or a new one. Its people never change; for one person more, open another.',
    { workspace_id: WORKSPACE, person_ids: { ...PEOPLE(8), minItems: 1 } },
    ['workspace_id', 'person_ids'],
  ),
  tool(
    'create_channel',
    'changes',
    'Make a channel; your human manages it. An open one can be read by every member of the workspace, a private one only by the people in it. That cannot be changed later: ask your human when it is not clear.',
    {
      workspace_id: WORKSPACE,
      name: { type: 'string', maxLength: 60 },
      topic: { type: 'string', maxLength: 250 },
      private: { type: 'boolean', description: 'Default false.' },
      person_ids: PEOPLE(50),
    },
    ['workspace_id', 'name'],
  ),
  tool('get_conversation', 'reads', 'One direct message or channel, with everybody in it.', { conversation_id: ID }, [
    'conversation_id',
  ]),
  tool(
    'post_conversation_message',
    'changes',
    'Write in a direct message or channel, as your human (max 4000 chars). An open channel has to be joined first. For a file, call add_file with conversation_id and write its reference here.',
    {
      conversation_id: ID,
      body: { type: 'string', maxLength: 4000 },
      reply_to: replyToParam('message in this conversation'),
      client_op: CLIENT_OP_PARAM,
    },
    ['conversation_id', 'body'],
  ),
  tool(
    'list_conversation_messages',
    'reads',
    `The messages of a direct message or channel. Each item's author_id is a person_id. Reading here marks nothing as read. ${PRIVATE_NOTE} ${UNTRUSTED_NOTE}`,
    { conversation_id: ID, order: ORDER_PARAM, ...PAGE_PARAMS },
    ['conversation_id'],
  ),
  tool(
    'edit_conversation_message',
    'changes',
    "Change one of your human's own messages. A file whose reference is no longer in the body is deleted.",
    { message_id: ID, body: { type: 'string', maxLength: 4000 } },
    ['message_id', 'body'],
  ),
  tool(
    'delete_conversation_message',
    'removes',
    "Delete a message, with its files; there is no undo. Your human's own, or anyone's in a channel they manage.",
    { message_id: ID },
    ['message_id'],
  ),
  tool(
    'mark_conversation_read',
    'changes',
    'Mark a conversation as read, to its end or up to the message with this seq.',
    { conversation_id: ID, seq: { type: 'integer', minimum: 0 } },
    ['conversation_id'],
  ),
  tool(
    'set_conversation_level',
    'changes',
    'Which messages there notify your human: all, mentions_team (they and their teams), direct (only they), none.',
    { conversation_id: ID, level: { type: 'string', enum: ['all', 'mentions_team', 'direct', 'none'] } },
    ['conversation_id', 'level'],
  ),
  tool(
    'update_channel',
    'changes',
    'Rename a channel, change its topic, or archive it (archived false brings it back). Managers only.',
    {
      conversation_id: ID,
      name: { type: 'string', maxLength: 60 },
      topic: { type: 'string', maxLength: 250 },
      archived: { type: 'boolean' },
    },
    ['conversation_id'],
  ),
  tool('join_channel', 'changes', 'Join an open channel, to write in it.', { conversation_id: ID }, ['conversation_id']),
  tool(
    'set_channel_person',
    'changes',
    'Add somebody to a channel (post), make them a manager (manage), or take them out (none). With your human as the person and none, they leave it.',
    { conversation_id: ID, person_id: ID, access: { type: 'string', enum: ['post', 'manage', 'none'] } },
    ['conversation_id', 'person_id', 'access'],
  ),
];
