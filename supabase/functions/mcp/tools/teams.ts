// Workspace teams — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, PAGE_PARAMS } from './shared.ts';

export const teamsTools: ToolDef[] = [
  {
    name: 'list_teams',
    effect: 'reads',
    description:
      "A workspace's teams with their members (ids and team roles), oldest first. deleted: true lists the deactivated ones instead, which reinstate_team can bring back.",
    inputSchema: {
      type: 'object',
      properties: { workspace_id: { type: 'string', format: 'uuid' }, deleted: { type: 'boolean' }, ...PAGE_PARAMS },
      required: ['workspace_id'],
      additionalProperties: false,
    },
    op: 'list_teams',
  },
  {
    name: 'create_team',
    effect: 'changes',
    description:
      'Create a team in a workspace (workspace owners/admins only; owners are not auto-added as members — they manage via workspace powers).',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 60 },
        description: { type: 'string', maxLength: 500 },
      },
      required: ['workspace_id', 'name'],
      additionalProperties: false,
    },
    op: 'create_team',
  },
  {
    name: 'update_team',
    effect: 'changes',
    description: 'Update a team: name and/or description.',
    inputSchema: {
      type: 'object',
      properties: {
        team_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 60 },
        description: { type: 'string', maxLength: 500 },
      },
      required: ['team_id'],
      additionalProperties: false,
    },
    op: 'update_team',
  },
  {
    name: 'deactivate_team',
    effect: 'removes',
    description:
      "Put a team away. Refuses while it has members: remove them first. It loses its access to boards for good; its name stays readable where it was mentioned. reinstate_team brings the team back, without members or board access. Workspace owners/admins only.",
    inputSchema: {
      type: 'object',
      properties: {
        team_id: { type: 'string', format: 'uuid' },
      },
      required: ['team_id'],
      additionalProperties: false,
    },
    op: 'delete_team',
  },
  {
    name: 'reinstate_team',
    effect: 'changes',
    description:
      "Bring back a deactivated team (workspace owners/admins). It returns without members or board access: add them again. Its id comes from list_teams with deleted: true.",
    inputSchema: {
      type: 'object',
      properties: {
        team_id: { type: 'string', format: 'uuid' },
      },
      required: ['team_id'],
      additionalProperties: false,
    },
    op: 'reinstate_team',
  },
  {
    name: 'add_team_member',
    effect: 'changes',
    description: 'Add (or change the role of) a person on a team. The person must already be a workspace member.',
    inputSchema: {
      type: 'object',
      properties: {
        team_id: { type: 'string', format: 'uuid' },
        user_id: { type: 'string', format: 'uuid' },
        role: { type: 'string', enum: ['member', 'admin'] },
      },
      required: ['team_id', 'user_id'],
      additionalProperties: false,
    },
    op: 'add_team_member',
  },
  {
    name: 'set_team_member_role',
    effect: 'changes',
    description:
      'Make someone on a team a team admin, or a member again. updated: false means nothing changed: they are not on the team, or you cannot manage it.',
    inputSchema: {
      type: 'object',
      properties: {
        team_id: { type: 'string', format: 'uuid' },
        user_id: { type: 'string', format: 'uuid' },
        role: { type: 'string', enum: ['member', 'admin'] },
      },
      required: ['team_id', 'user_id', 'role'],
      additionalProperties: false,
    },
    op: 'set_team_member_role',
  },
  {
    name: 'remove_team_member',
    effect: 'removes',
    description:
      "Take a person off a team. They lose the board access that team gave them. Undo with add_team_member.",
    inputSchema: {
      type: 'object',
      properties: { team_id: { type: 'string', format: 'uuid' }, user_id: { type: 'string', format: 'uuid' } },
      required: ['team_id', 'user_id'],
      additionalProperties: false,
    },
    op: 'remove_team_member',
  },
];
