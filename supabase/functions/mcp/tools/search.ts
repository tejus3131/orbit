// Cross-entity search — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, PAGE_PARAMS, STATUS_PARAM, UNTRUSTED_NOTE } from './shared.ts';

export const searchTools: ToolDef[] = [
  {
    name: 'search',
    description: `Search boards, cards, card comments and board messages. Cards, and comments on them, come from open cards only unless status says otherwise. A bare integer or #N looks a card up by number, open or resolved: exact matches first, one per workspace at most. For your own work use type 'card' with assignee 'me'. Results carry a type, board name, author name, and the card's number, title and list; a long text is cut to the part that matched. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Case-insensitive substring match. A bare integer or #N is a card-number lookup: exact number matches first, then text matches on the digits.',
        },
        type: { type: 'string', enum: ['card', 'comment', 'message', 'board', 'all'] },
        author_id: { type: 'string', format: 'uuid' },
        team_id: { type: 'string', format: 'uuid', description: "Only results whose author is on this team." },
        board_id: { type: 'string', format: 'uuid' },
        status: STATUS_PARAM,
        assignee: {
          type: 'string',
          description:
            "Cards assigned to 'me', a person_id or a group id. A person includes the groups they are in.",
        },
        tag_id: { type: 'string', format: 'uuid', description: 'Cards carrying this tag.' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        from: { type: 'string', description: 'ISO 8601; lower bound on created_at (updated_at for type=board).' },
        to: { type: 'string', description: 'ISO 8601; upper bound on created_at (updated_at for type=board).' },
        ...PAGE_PARAMS,
      },
      additionalProperties: false,
    },
    op: 'search',
  },
];
