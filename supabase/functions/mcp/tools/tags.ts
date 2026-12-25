// Workspace tags — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, PAGE_PARAMS } from './shared.ts';

export const tagsTools: ToolDef[] = [
  {
    name: 'list_tags',
    effect: 'reads',
    description:
      'The workspace\'s shared tags (id, name, description).',
    inputSchema: {
      type: 'object',
      properties: { workspace_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['workspace_id'],
      additionalProperties: false,
    },
    op: 'list_tags',
  },
  {
    name: 'create_tag',
    effect: 'changes',
    description:
      'Create a tag in a workspace, or return the existing one with the same name (find-or-create). Names are lowercased, max 24 chars.',
    inputSchema: {
      type: 'object',
      properties: {
        workspace_id: { type: 'string', format: 'uuid' },
        name: { type: 'string', maxLength: 24 },
        description: { type: 'string', maxLength: 500 },
      },
      required: ['workspace_id', 'name'],
      additionalProperties: false,
    },
    op: 'create_tag',
  },
  {
    name: 'rename_tag',
    effect: 'changes',
    description: 'Rename a tag. Workspace owners/admins only.',
    inputSchema: {
      type: 'object',
      properties: { tag_id: { type: 'string', format: 'uuid' }, name: { type: 'string', maxLength: 24 } },
      required: ['tag_id', 'name'],
      additionalProperties: false,
    },
    op: 'rename_tag',
  },
  {
    name: 'merge_tags',
    effect: 'removes',
    description:
      "Merge one tag into another, for good: there is no undo. Every card, and every mention, of source_tag_id gets target_tag_id instead, and the source tag is gone. Workspace owners/admins only.",
    inputSchema: {
      type: 'object',
      properties: {
        source_tag_id: { type: 'string', format: 'uuid' },
        target_tag_id: { type: 'string', format: 'uuid' },
      },
      required: ['source_tag_id', 'target_tag_id'],
      additionalProperties: false,
    },
    op: 'merge_tags',
  },
];
