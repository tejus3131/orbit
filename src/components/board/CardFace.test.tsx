// CardFace tests — the surface switch that proves #134's first slice:
// the face resolves its card from the entity store by id (the
// canonical-test surface from docs/architecture/ui-data.md), with the
// view slice only as the presentational fallback (rule 4). One store
// write repaints the face; no prop change, no refetch.
import { describe, expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
import { flush } from 'solid-js';

import { CardFace } from './CardFace';
import { EntityContext, createEntityStore } from '../../lib/entity-store';
import type { CardView } from '../../lib/boards';

const card = (overrides: Partial<CardView> = {}): CardView => ({
  id: 'c1',
  board_id: 'b1',
  list_id: 'l1',
  title: 'snapshot title',
  description: '',
  position: 1,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  client_op: null,
  number: null,
  resolved_at: null,
  resolved_by: null,
  links: [],
  claim: null,
  status_line: '',
  needs_you: false,
  questions: [],
  comment_count: 0,
  last_comment_at: null,
  priority: null,
  tags: [],
  assignees: [],
  ...overrides,
});

const harness = (slice: CardView) => {
  const store = createEntityStore();
  const utils = render(() => (
    <EntityContext value={store}>
      <CardFace card={slice} members={[]} />
    </EntityContext>
  ));
  return { store, ...utils };
};

describe('CardFace (#134 surface switch)', () => {
  it('paints the slice when the store has no row yet (cold paint, temp rows)', () => {
    const h = harness(card());
    expect(h.container.textContent).toContain('snapshot title');
    h.unmount();
  });

  it('the store row wins once one exists — a write repaints the face in the same pass', () => {
    const h = harness(card());
    // A snapshot lands: the face resolves by id from here on.
    h.store.cardById('c1'); // no-op read; the ingest below does the write
    h.store.ingestBoardSnapshot({
      board: {
        id: 'b1',
        name: 'Board',
        created_by: 'u1',
        workspace_id: 'ws1',
        created_at: '',
        updated_at: '',
        client_op: null,
        description: '',
        access_delegation: false,
        retired_at: null,
        retired_by: null,
      },
      lists: [],
      cards: [card({ title: 'durable title' })],
      revision: 1,
      myAccess: 'edit',
      denied: false,
    });
    flush();
    expect(h.container.textContent).toContain('durable title');
    // The op path's decode: ONE store write, the face moves with it —
    // the slice prop still holds the old title, and is never read.
    h.store.writeBoardOp({ kind: 'update-card', cardId: 'c1', title: 'renamed' }, 'now');
    flush();
    expect(h.container.textContent).toContain('renamed');
    expect(h.container.textContent).not.toContain('durable title');
    h.unmount();
  });

  it('the chips derive from the links, not the slice, when the store has the row', () => {
    const h = harness(card({ tags: [{ id: 't1', name: 'slice-name' }] }));
    h.store.ingestBoardSnapshot({
      board: {
        id: 'b1',
        name: 'Board',
        created_by: 'u1',
        workspace_id: 'ws1',
        created_at: '',
        updated_at: '',
        client_op: null,
        description: '',
        access_delegation: false,
        retired_at: null,
        retired_by: null,
      },
      lists: [],
      cards: [card({ tags: [{ id: 't1', name: 'ingested-name' }] })],
      revision: 1,
      myAccess: 'edit',
      denied: false,
    });
    flush();
    // The link set came from the same snapshot as the row; the chip's
    // name resolves from the store's tag row (phase 1), never the slice.
    expect(h.container.textContent).toContain('#ingested-name');
    h.unmount();
  });

  it('says where the card stands and that it waits for a person', () => {
    const h = harness(card({ status_line: 'Fix is in review', needs_you: true }));
    expect(h.container.querySelector('[data-status-line]')?.textContent).toBe('Fix is in review');
    expect(h.container.querySelector('[data-needs-you]')).not.toBeNull();
    h.unmount();
    const calm = harness(card());
    expect(calm.container.querySelector('[data-status-line], [data-needs-you]')).toBeNull();
    calm.unmount();
  });
});
