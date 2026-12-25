// Board structure: boards, lists, and card create/update — the first
// contiguous run of the TOOLS registry (../tools.ts assembles the
// runs; order here is tools/list order).

import {
  type ToolDef,
  LINK_URL_PARAM,
  PAGE_PARAMS,
  STATUS_PARAM,
  UNTRUSTED_NOTE,
} from './shared.ts';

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
    description: `One board with its lists, in board order. Each has open_cards, its column (1 is the leftmost; lists with the same number are stacked in one column) and resolves_cards: moving a card into such a list also resolves it. Then get_cards for the cards and list_board_messages for the board chat. The board carries your_access: 'edit' or 'view' — on a view board, writes fail with a read-only error. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { board_id: { type: 'string', format: 'uuid' } },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'get_board',
  },
  {
    name: 'get_cards',
    description: `Cards of one list (list_id) or a whole board (board_id), in board order. Open cards only unless status says otherwise. Each is a brief: id, number, title, list, position, priority, assignee and tag names, links, who has claimed it (claim), comment count, updated_at (comments and every other change count) and the first line of the last comment. To see what changed since your last run, pass updated_since. Read one in full with get_card. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        board_id: { type: 'string', format: 'uuid', description: 'Instead of list_id: every list.' },
        status: STATUS_PARAM,
        include_description: {
          type: 'boolean',
          description: 'Add each full description. Default false: they can be long.',
        },
        description_chars: {
          type: 'integer',
          minimum: 1,
          maximum: 8000,
          description: 'Add each description, cut to this many characters (… marks a cut one).',
        },
        updated_since: {
          type: 'string',
          description:
            'ISO 8601. Only cards changed or commented on at or after this time. Add status all to see the ones resolved since.',
        },
        ...PAGE_PARAMS,
      },
      additionalProperties: false,
    },
    op: 'get_cards',
  },
  {
    name: 'get_card',
    description: `One card in full, open or resolved: description, assignees and tags with their ids, board, who created and resolved it. By card_id, or by board_id and number (the #12 people write). Its comments are in list_comments, its history in get_card_events. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        board_id: { type: 'string', format: 'uuid' },
        number: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
    op: 'get_card',
    grant: 'get_cards',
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
    name: 'delete_board',
    description: `Retire a board (#268): it leaves the dashboard, pickers and search, becomes read-only for everyone, and everything inside it — lists, cards, chat, history — is kept. Reversible with revive_board. Nothing is deleted: a board that still holds OPEN cards refuses (resolve them first), and a board that holds resolved work retires but keeps it. Fails on boards where you only have view access (get_board shows your_access: 'view').`,
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'delete_board',
  },
  {
    name: 'revive_board',
    description: `Bring a retired board back: it returns to the dashboard, pickers and search, editable again, with everything it kept while retired. The same right as retiring (board owner or workspace owner/admin). A board that was never retired answers { revived: false, already_live: true }.`,
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'revive_board',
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
    name: 'update_list',
    description: 'Update a list: name, description, and resolves_cards: true makes moving a card into the list resolve it (cards already there stay open). Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 80 },
        description: { type: 'string', maxLength: 2000 },
        resolves_cards: { type: 'boolean' },
      },
      required: ['list_id'],
      additionalProperties: false,
    },
    op: 'update_list',
  },
  {
    name: 'move_list',
    description:
      "Move a list on its board, for everyone. With before_list_id or after_list_id it stands beside that list's column; add stack: true to put it in the same column, right above or below that list. With neither, a stacked list gets its own column again. Returns all lists in their new order with their column. Cards do not move.",
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        before_list_id: { type: 'string', format: 'uuid' },
        after_list_id: { type: 'string', format: 'uuid' },
        stack: { type: 'boolean', description: 'Share the column of the other list.' },
      },
      required: ['list_id'],
      additionalProperties: false,
    },
    op: 'move_list',
    grant: 'update_list',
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
    description: 'Create a card in a list (appended to the end), with its tags, assignees and links if you pass them. People it is assigned to or whose name the description mentions are notified. Returns its card_id and number. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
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
        tag_ids: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          description: 'Tags of this workspace (see list_tags). An unknown one refuses the call: no card is made.',
        },
        assignees: {
          type: 'array',
          items: { type: 'string', format: 'uuid' },
          description: "Team ids: a person's person_id from list_workspace_members, or a group from list_teams. An unknown one refuses the call: no card is made.",
        },
        links: {
          type: 'array',
          items: {
            type: 'object',
            properties: { url: LINK_URL_PARAM, title: { type: 'string', maxLength: 200 } },
            required: ['url'],
          },
          description:
            'Pull requests, issues or pages. If another open card of the board has one of them, the call fails with ORB_CONFLICT and no card is made.',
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
      'Update a card: title, description, priority, assignees, and/or tag_ids. Assignees and tag_ids are FULL replacement sets (like the web app). Assignees are team ids: a person\'s person_id from list_workspace_members, or a group from list_teams. Newly assigned people get an assignment notification. Boards where you only have view access (get_board shows your_access: \'view\') fail with a read-only error instead of editing.',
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
          description: 'Full replacement set of assignee team ids (person_id for a person, or a group team id); newly added people get an assignment notification.',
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
