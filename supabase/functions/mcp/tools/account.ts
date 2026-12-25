// Account and workspaces: profile, workspaces, members, pending
// invites, create — a contiguous run of the TOOLS registry (../tools.ts).

import { type ToolDef, PAGE_PARAMS } from './shared.ts';

export const accountTools: ToolDef[] = [
  {
    name: 'get_me',
    effect: 'reads',
    description: 'Your own profile (display name, email, avatar) and current status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    op: 'get_me',
  },
  {
    name: 'update_me',
    effect: 'changes',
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
    effect: 'reads',
    description:
      'Every workspace you belong to, with your role in each.',
    inputSchema: {
      type: 'object',
      properties: { ...PAGE_PARAMS },
      additionalProperties: false,
    },
    op: 'list_workspaces',
  },
  {
    name: 'list_workspace_members',
    effect: 'reads',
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
    effect: 'reads',
    description:
      'Profile summary for one user (display name, email, avatar). Only users you share a workspace with resolve; anyone else is "user not found or not visible".',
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
    effect: 'reads',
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
    name: 'revoke_invite',
    effect: 'removes',
    description:
      "Cancel a pending invite (owners/admins). Its link stops working; invite_member invites the person again. The id comes from list_pending_invites.",
    inputSchema: {
      type: 'object',
      properties: {
        invite_id: { type: 'string', format: 'uuid' },
      },
      required: ['invite_id'],
      additionalProperties: false,
    },
    op: 'revoke_invite',
  },
  {
    name: 'update_member_role',
    effect: 'removes',
    description:
      'Change what someone is in a workspace: owner, admin or member. Owners/admins only; only an owner can make or change an owner, and never your own role.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_id: { type: 'string', format: 'uuid' },
        user_id: { type: 'string', format: 'uuid', description: 'The id from list_workspace_members, not person_id.' },
        role: { type: 'string', enum: ['owner', 'admin', 'member'] },
      },
      required: ['workspace_id', 'user_id', 'role'],
      additionalProperties: false,
    },
    op: 'update_member_role',
  },
  {
    name: 'create_workspace',
    effect: 'changes',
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
  {
    name: 'update_workspace',
    effect: 'changes',
    description:
      "Change a workspace's name, who may create boards, or which email domains can be invited (owners only). Send only what changes; invite_domains replaces the whole list ([] allows any), and list_workspaces shows the current one.",
    inputSchema: {
      type: 'object',
      properties: {
        workspace_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 80 },
        board_creation: { type: 'string', enum: ['admins', 'team_admins', 'everyone'] },
        invite_domains: { type: 'array', items: { type: 'string', maxLength: 100 } },
      },
      required: ['workspace_id'],
      additionalProperties: false,
    },
    op: 'update_workspace',
  },
];
