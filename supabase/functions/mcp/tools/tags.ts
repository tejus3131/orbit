// Workspace tags — a contiguous run of the TOOLS registry
// (../tools.ts).

import { type ToolDef, PAGE_PARAMS } from './shared.ts';

export const tagsTools: ToolDef[] = [
  {
    name: 'list_tags',
    description:
      'The workspace\'s shared tags (id, name, description). Returns { items, next_cursor } — pass next_cursor as cursor to page through.',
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
    description:
      'Merge one tag into another: every card linked to source_tag_id becomes linked to target_tag_id instead, then the source tag is deleted. Workspace owners/admins only.',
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
