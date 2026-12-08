// Account and workspaces: profile, workspaces, members, pending
// invites, create — a contiguous run of the TOOLS registry (../tools.ts).

import { type ToolDef, PAGE_PARAMS } from './shared.ts';

export const accountTools: ToolDef[] = [
  {
    name: 'get_me',
    description: 'Your own profile (display name, email, avatar) and current status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    op: 'get_me',
  },
  {
    name: 'update_me',
    description: 'Update your own display name (max 80 chars).',
    inputSchema: {
      type: 'object',
      properties: { display_name: { type: 'string', maxLength: 80 } },
      required: ['display_name'],
      additionalProperties: false,
    },
    op: 'update_me',
  },
  {
    name: 'list_workspaces',
    description:
      'Every workspace you belong to, with your role in each. Returns { items, next_cursor } — pass next_cursor as cursor to page through.',
    inputSchema: {
      type: 'object',
      properties: { ...PAGE_PARAMS },
      additionalProperties: false,
    },
    op: 'list_workspaces',
  },
  {
    name: 'list_workspace_members',
    description:
      'Members of a workspace with display names, emails, their workspace role, and person_id (their team in this workspace). Use person_id to mention or assign someone, and id (the account) for access and membership tools. Returns { items, next_cursor }.',
    inputSchema: {
      type: 'object',
      properties: { workspace_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['workspace_id'],
      additionalProperties: false,
    },
    op: 'list_workspace_members',
  },
  {
    name: 'get_user',
    description:
      'Profile summary for one user (display name, username, email, avatar). Only users you share a workspace with resolve; anyone else is "user not found or not visible".',
    inputSchema: {
      type: 'object',
      properties: { user_id: { type: 'string', format: 'uuid' } },
      required: ['user_id'],
      additionalProperties: false,
    },
    op: 'get_user',
  },
  {
    name: 'list_pending_invites',
    description:
      'Pending workspace invites: who was invited, when, by whom (display name), status, and when the invite expires (expired: true past its seven-day window). Workspace owners/admins only.',
    inputSchema: {
      type: 'object',
      properties: { workspace_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['workspace_id'],
      additionalProperties: false,
    },
    op: 'list_pending_invites',
  },
  {
    name: 'create_workspace',
    description:
      'Create a workspace (you become its owner). The new workspace joins THIS connection\'s scope with full workspace permissions — narrow them from the connection page link in the result if that is more than the user wants.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', maxLength: 80 } },
      required: ['name'],
      additionalProperties: false,
    },
    op: 'create_workspace',
  },
];
