// Card activity: moves, the never-delete refusal, comments, and the
// event timeline — a contiguous run of the TOOLS registry (../tools.ts).

import { type ToolDef, ORDER_PARAM, PAGE_PARAMS, MENTION_SYNTAX, UNTRUSTED_NOTE } from './shared.ts';

export const cardsTools: ToolDef[] = [
  {
    name: 'move_card',
    description:
      'Move a card to a list. With position: an absolute number (use whole numbers, 1, 2, 3…). Without position: appends at the end of the list — atomic and safe for concurrent movers. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        list_id: { type: 'string', format: 'uuid' },
        position: { type: 'number', description: 'Omit to append at the end of the list.' },
      },
      required: ['card_id', 'list_id'],
      additionalProperties: false,
    },
    op: 'move_card',
  },
  {
    name: 'resolve_card',
    description:
      'Mark a card done. It leaves the board and every default list, and its number, comments and history stay. Cards are never deleted: resolve one that is finished or no longer wanted.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'resolve_card',
  },
  {
    name: 'unresolve_card',
    description:
      'Reopen a resolved card: it comes back to its list.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'unresolve_card',
  },
  {
    name: 'add_comment',
    description: `Comment on a card (max 4000 chars). ${MENTION_SYNTAX}`,
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, body: { type: 'string', maxLength: 4000 } },
      required: ['card_id', 'body'],
      additionalProperties: false,
    },
    op: 'add_comment',
  },
  {
    name: 'edit_comment',
    description:
      'Edit a card comment. Authors edit their own only. The comment keeps an edited marker.',
    inputSchema: {
      type: 'object',
      properties: { comment_id: { type: 'string', format: 'uuid' }, body: { type: 'string', maxLength: 4000 } },
      required: ['comment_id', 'body'],
      additionalProperties: false,
    },
    op: 'edit_comment',
  },
  {
    name: 'delete_comment',
    description:
      'Delete a card comment (soft delete with a visible tombstone). Authors delete their own; workspace owners/admins and team admins (on boards their team edits) can delete anyone\'s.',
    inputSchema: {
      type: 'object',
      properties: { comment_id: { type: 'string', format: 'uuid' } },
      required: ['comment_id'],
      additionalProperties: false,
    },
    op: 'delete_comment',
  },
  {
    name: 'list_comments',
    description: `Comments on a card. Each item's author_id is a person_id; agent: true means one of their agents wrote it, and connection_name says which. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, order: ORDER_PARAM, ...PAGE_PARAMS },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'list_comments',
  },
  {
    name: 'get_card_events',
    description: `The card's activity timeline: created, renamed, priority changes, description edits, list moves, assignee changes — with actor display names, and connection_name when an agent did it. Oldest first. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'get_card_events',
  },
];
