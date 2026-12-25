// Mentions and board access: check, grant, request, resolve — a
// contiguous run of the TOOLS registry (../tools.ts).

import { type ToolDef } from './shared.ts';

export const accessTools: ToolDef[] = [
  {
    name: 'check_mention_access',
    effect: 'reads',
    description:
      'Before mentioning people/teams in a board they may not see: returns blocked_users and blocked_teams (with display names) plus can_grant and can_request, so you can STOP and let your human decide. Mentions that reach nobody otherwise fail silently.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        user_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        team_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'check_mention_access',
  },
  {
    name: 'grant_board_access',
    effect: 'changes',
    description:
      'Grant board access to users/teams and deliver the withheld mention. Only when the board\'s access delegation is on, or you are a workspace owner/admin (check_mention_access reports can_grant).',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        user_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        team_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        card_id: { type: 'string', format: 'uuid', description: 'Where the mention happened, if on a card.' },
        body: { type: 'string', description: 'Excerpt of the mentioning text (max 200 chars).' },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'grant_board_access',
  },
  {
    name: 'set_board_access',
    effect: 'removes',
    description:
      "Set what one person or one team may do on a board: edit, view, or none (takes away what was given to them directly). Works at once; undo by setting the old access again. Workspace owners/admins, or whoever the board lets manage access. To let someone in because you mentioned them, use grant_board_access: it also delivers the mention.",
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        user_id: { type: 'string', format: 'uuid', description: 'A person: the id from list_workspace_members, not person_id.' },
        team_id: { type: 'string', format: 'uuid', description: 'Instead of user_id: a team from list_teams.' },
        access: { type: 'string', enum: ['edit', 'view', 'none'] },
      },
      required: ['board_id', 'access'],
      additionalProperties: false,
    },
    op: 'change_board_access',
    grant: 'set_board_access',
  },
  {
    name: 'request_board_access',
    effect: 'changes',
    description:
      'Ask the workspace owners/admins to grant access for users/teams you mentioned (every one of them gets an access_request notification). Use when can_grant is false. Returns how many admins were asked.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        user_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        team_ids: { type: 'array', items: { type: 'string', format: 'uuid' } },
        card_id: { type: 'string', format: 'uuid' },
        body: { type: 'string', maxLength: 200 },
      },
      required: ['board_id'],
      additionalProperties: false,
    },
    op: 'request_board_access',
  },
  {
    name: 'answer_access_request',
    effect: 'changes',
    description:
      "Answer someone who asked for access to a board: grant: true lets them in and delivers the mention that waited, false says no. The asker is told, and the request is gone for every admin. Workspace owners/admins only.",
    inputSchema: {
      type: 'object',
      properties: {
        board_id: { type: 'string', format: 'uuid' },
        user_id: { type: 'string', format: 'uuid', description: 'The subject person (for user requests).' },
        team_id: { type: 'string', format: 'uuid', description: 'The subject team (for team requests).' },
        grant: { type: 'boolean' },
      },
      required: ['board_id', 'grant'],
      additionalProperties: false,
    },
    op: 'resolve_access_request',
  },
];
