// Board chat messages — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, CLIENT_OP_PARAM, ORDER_PARAM, PAGE_PARAMS, MENTION_SYNTAX, UNTRUSTED_NOTE, replyToParam } from './shared.ts';

export const chatTools: ToolDef[] = [
  {
    name: 'post_board_message',
    effect: 'changes',
    description: `Post a message to a board chat (max 4000 chars). ${MENTION_SYNTAX} Board chat needs edit access — on view-only boards this fails with a read-only error (card comments are still allowed).`,
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        body: { type: 'string', maxLength: 4000 },
        reply_to: replyToParam('message in this chat'),
        client_op: CLIENT_OP_PARAM,
      },
      required: ['board_id', 'body'],
      additionalProperties: false,
    },
    op: 'post_board_message',
  },
  {
    name: 'edit_board_message',
    effect: 'changes',
    description:
      'Edit a board chat message. Authors edit their own only. Edits are soft — the row keeps an edited marker.',
    inputSchema: {
      type: 'object',
      properties: { message_id: { type: 'string', format: 'uuid' }, body: { type: 'string', maxLength: 4000 } },
      required: ['message_id', 'body'],
      additionalProperties: false,
    },
    op: 'edit_board_message',
  },
  {
    name: 'delete_board_message',
    effect: 'removes',
    description:
      "Delete a board chat message; there is no undo. A line stays that says who deleted it. Authors delete their own; workspace owners/admins and team admins (on boards their team edits) can delete anyone's.",
    inputSchema: {
      type: 'object',
      properties: { message_id: { type: 'string', format: 'uuid' } },
      required: ['message_id'],
      additionalProperties: false,
    },
    op: 'delete_board_message',
  },
  {
    name: 'list_board_messages',
    effect: 'reads',
    description: `Board chat messages. Each item's author_id is a person_id; reply_to is the message it answers. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' }, order: ORDER_PARAM, ...PAGE_PARAMS },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'list_board_messages',
  },
  {
    name: 'set_chat_level',
    effect: 'changes',
    description:
      "Set which messages of a board's chat, or of one card's comments, notify you: all, mentions_team (you and your teams, the default), direct (only you), none.",
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        card_id: { type: 'string', format: 'uuid', description: 'Instead of board_id.' },
        level: { type: 'string', enum: ['all', 'mentions_team', 'direct', 'none'] },
      },
      required: ['level'],
      additionalProperties: false,
    },
    op: 'set_chat_level',
  },
];
