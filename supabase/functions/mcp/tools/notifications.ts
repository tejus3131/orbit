// The registry's trailing run: workspace invites, notifications, and
// your status — assembled into TOOLS by ../tools.ts.

import { type ToolDef, PAGE_PARAMS, UNTRUSTED_NOTE } from './shared.ts';

export const notificationsTools: ToolDef[] = [
  {
    name: 'invite_member',
    description:
      'Invite an email to a workspace (owners/admins; the domain allowlist applies). Returns the accept path to share. Inviting an address again restarts its seven-day window on the same accept link, so this is also the resend for an expired invite.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_id: { type: 'string', format: 'uuid' },
        email: { type: 'string' },
        role: { type: 'string', enum: ['member', 'admin'] },
      },
      required: ['workspace_id', 'email'],
      additionalProperties: false,
    },
    op: 'invite_member',
  },
  {
    name: 'list_notifications',
    description: `Your notifications (mentions, assignments, invites, access requests), newest first, with display names for actor/subject. Returns { items, next_cursor } — pass next_cursor as cursor to page through. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        ...PAGE_PARAMS,
        filter: {
          type: 'string',
          enum: ['all', 'unread', 'read'],
          description: 'all (default), unread only, or read only.',
        },
      },
      additionalProperties: false,
    },
    op: 'list_notifications',
  },
  {
    name: 'mark_notification_read',
    description: 'Mark one of your notifications read.',
    inputSchema: {
      type: 'object',
      properties: { notification_id: { type: 'string', format: 'uuid' } },
      required: ['notification_id'],
      additionalProperties: false,
    },
    op: 'mark_notification_read',
  },
  {
    name: 'mark_notification_unread',
    description: 'Mark one of your notifications unread again.',
    inputSchema: {
      type: 'object',
      properties: { notification_id: { type: 'string', format: 'uuid' } },
      required: ['notification_id'],
      additionalProperties: false,
    },
    op: 'mark_notification_unread',
  },
  {
    name: 'mark_all_notifications_read',
    description: 'Mark every unread notification of yours read. Returns how many were marked.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    op: 'mark_all_notifications_read',
  },
  {
    name: 'set_status',
    description: 'Set your status (emoji, short text, do-not-disturb). Clear with empty values.',
    inputSchema: {
      type: 'object',
      properties: {
        emoji: { type: 'string', maxLength: 4 },
        label: { type: 'string', maxLength: 60 },
        dnd: { type: 'boolean' },
        minutes: {
          type: 'integer',
          minimum: 1,
          maximum: 10080,
          description:
            'Minutes until the status clears itself (the web picker: 30 min … 4 hours). Omit for no limit.',
        },
      },
      additionalProperties: false,
    },
    op: 'set_status',
  },
];
