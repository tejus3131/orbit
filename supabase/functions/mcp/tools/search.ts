// Cross-entity search — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, PAGE_PARAMS, UNTRUSTED_NOTE } from './shared.ts';

export const searchTools: ToolDef[] = [
  {
    name: 'search',
    description: `Search across boards, cards, card comments, and board messages. Filters: query (case-insensitive substring), type ('card' | 'comment' | 'message' | 'board' | 'all'), author_id (a person_id), team_id (author's team), board_id, tag_id (cards), priority (cards), from/to (ISO 8601, bounds created_at). A bare integer or #N query is a card-number lookup: cards carrying that number rank first (numbers are unique per workspace, so at most one card per workspace — every workspace the connection can see is returned), then the usual text matches on the digits. Results carry a type discriminator plus board name and card number/title for context. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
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
