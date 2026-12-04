// Board structure: boards, lists, and card create/update — the first
// contiguous run of the TOOLS registry (../tools.ts assembles the
// runs; order here is tools/list order).

import { type ToolDef, PAGE_PARAMS, UNTRUSTED_NOTE } from './shared.ts';

export const boardsTools: ToolDef[] = [
  {
    name: 'list_boards',
    description:
      'List boards the account can see, newest activity first. Returns { items, next_cursor } — pass next_cursor as cursor to page through.',
    inputSchema: {
      type: 'object',
      properties: { ...PAGE_PARAMS },
      additionalProperties: false,
    },
    op: 'list_boards',
  },
  {
    name: 'get_board',
    description: `One board with its lists (no cards or messages). Use this to discover list ids, then get_cards(list_id) for cards and list_board_messages(board_id) for the board chat. The board carries your_access: 'edit' or 'view' — on a view board, writes fail with a read-only error. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' } },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'get_board',
  },
  {
    name: 'get_board_full',
    description: `Legacy one-call payload: board + lists + ALL cards + ALL chat messages, unpaged. Flooding risk on active boards — prefer get_board + get_cards + list_board_messages. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' } },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'get_board_full',
  },
  {
    name: 'get_cards',
    description: `Cards in one list, in board order, each with its tags (id + name). Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { list_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['list_id'],
      additionalProperties: false,
    },
    op: 'get_cards',
  },
  {
    name: 'create_board',
    description: 'Create a board (with default To do / In progress / Done lists).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 80 },
        workspace_id: { type: 'string', format: 'uuid', description: 'Optional; defaults to the first workspace.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    op: 'create_board',
  },
  {
    name: 'rename_board',
    description: 'Rename a board. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' }, name: { type: 'string', maxLength: 80 } },
      required: ['board_id', 'name'],
      additionalProperties: false,
    },
    op: 'rename_board',
  },
  {
    name: 'delete_board',
    description: `Delete a board and everything in it. Destructive. Boards where you only have view access (get_board shows your_access: 'view') fail with a read-only error instead of editing. Cards can never be deleted on their own — a board that still holds cards refuses unless force is true, the deliberate purge that removes them permanently.`,
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        force: {
          type: 'boolean',
          description:
            'Required to delete a board that still holds cards — a deliberate, fully destructive purge (cards included).',
        },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'delete_board',
  },
  {
    name: 'update_board',
    description:
      'Update a board: name, description, and/or access_delegation (who may grant board access — workspace owners/admins only). Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 80 },
        description: { type: 'string', maxLength: 4000 },
        access_delegation: { type: 'boolean' },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'update_board',
  },
  {
    name: 'create_list',
    description: 'Add a list (column) to a board. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' }, name: { type: 'string', maxLength: 80 } },
      required: ['board_id', 'name'],
      additionalProperties: false,
    },
    op: 'create_list',
  },
  {
    name: 'rename_list',
    description: 'Rename a list. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: { list_id: { type: 'string', format: 'uuid' }, name: { type: 'string', maxLength: 80 } },
      required: ['list_id', 'name'],
      additionalProperties: false,
    },
    op: 'rename_list',
  },
  {
    name: 'update_list',
    description: 'Update a list: name and/or description. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 80 },
        description: { type: 'string', maxLength: 2000 },
      },
      required: ['list_id'],
      additionalProperties: false,
    },
    op: 'update_list',
  },
  {
    name: 'delete_list',
    description: 'Delete a list. Refuses while the list has OPEN cards — move or resolve them first. Resolved cards do not count: they are kept (with their history) and the list just disappears from the board. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: { list_id: { type: 'string', format: 'uuid' } },
      required: ['list_id'],
      additionalProperties: false,
    },
    op: 'delete_list',
  },
  {
    name: 'create_card',
    description: 'Create a card in a list (appended to the end). Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 8000 },
        priority: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'urgent'],
          description: "Optional priority; omit for none.",
        },
      },
      required: ['list_id', 'title'],
      additionalProperties: false,
    },
    op: 'create_card',
  },
  {
    name: 'update_card',
    description:
      'Update a card: title, description, priority, assignees, and/or tag_ids. Assignees and tag_ids are FULL replacement sets (like the web app). Newly assigned users get an assignment notification. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 8000 },
        priority: {
          type: 'string',
          enum: ['', 'low', 'medium', 'high', 'urgent'],
          description: "Pass an empty string to clear.",
        },
        assignees: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          description: 'Full replacement set of assignee user ids; newly added users get an assignment notification.',
        },
        tag_ids: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          description: 'Full replacement set of tag ids (see list_tags); like the web app.',
        },
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'update_card',
  },
];
