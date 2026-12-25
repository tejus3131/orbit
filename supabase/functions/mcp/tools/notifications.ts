// The registry's trailing run: workspace invites, notifications, and
// your status — assembled into TOOLS by ../tools.ts.

import { type ToolDef, PAGE_PARAMS, UNTRUSTED_NOTE } from './shared.ts';

export const notificationsTools: ToolDef[] = [
  {
    name: 'invite_member',
    effect: 'changes',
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
    effect: 'reads',
    description: `Your notifications (mentions, assignments, cards that wait for your human, invites, access requests), newest first, with display names for actor/subject. ${UNTRUSTED_NOTE}`,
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
    effect: 'changes',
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
    effect: 'changes',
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
    effect: 'changes',
    description: 'Mark every unread notification of yours read. Returns how many were marked.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    op: 'mark_all_notifications_read',
  },
  {
    name: 'set_status',
    effect: 'changes',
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
  {
    name: 'set_work_hours',
    effect: 'changes',
    description:
      'Set your work hours. Outside them only direct mentions reach you. Replaces the whole setting: leave out start and end to turn work hours off. get_me shows the current ones.',
    inputSchema: {
      type: 'object',
      properties: {
        start: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$', description: '24-hour, like 09:30.' },
        end: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' },
        workdays: {
          type: 'array',
          items: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7] },
          description: '1 is Monday, 7 is Sunday. Default Monday to Friday.',
        },
      },
      additionalProperties: false,
    },
    op: 'set_work_hours',
  },
  {
    name: 'save_status_preset',
    effect: 'changes',
    description:
      'Save a status to pick again later (up to 8). It does not set it: use set_status for that.',
    inputSchema: {
      type: 'object',
      properties: {
        emoji: { type: 'string', maxLength: 4 },
        label: { type: 'string', maxLength: 60 },
        dnd: { type: 'boolean' },
      },
      required: ['emoji', 'label'],
      additionalProperties: false,
    },
    op: 'save_status_preset',
  },
  {
    name: 'delete_status_preset',
    effect: 'removes',
    description:
      "Remove a saved status by its place in the presets get_me returns, counting from 0. There is no undo: save it again.",
    inputSchema: {
      type: 'object',
      properties: {
        index: { type: 'integer', minimum: 0 },
      },
      required: ['index'],
      additionalProperties: false,
    },
    op: 'delete_status_preset',
  },
];
