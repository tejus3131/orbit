// The rt v2 spike's envelope codec + fold translation (card #133): the
// decoder must be strict (a malformed payload is dropped and counted,
// never thrown) and the translation must produce exactly the fold events
// the existing board-fold machinery consumes — including the new
// `card-row` event the typed envelope enables (the row ships in the
// payload; the fold applies it with no fetch).
import { describe, expect, it } from 'vitest';

import { applyFold, planFold } from '../board-fold';
import type { BoardSnapshot, CardView } from '../boards/types';
import type { ListRow } from '../boards/types';
import type { RtEntity } from './envelope';
import {
  decodeRtEnvelope,
  encodeRtEnvelope,
  envelopeBytes,
  envelopeToOutcomes,
  envelopeToFoldEvents,
} from './envelope';

const card = (over: Partial<CardView> = {}): CardView =>
  ({
    id: 'c1',
    board_id: 'b1',
    list_id: 'l1',
    title: 'Card one',
    position: 1,
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    client_op: null,
    tags: [],
    assignees: [],
    comment_count: 0,
    last_comment_at: null,
    ...over,
  }) as unknown as CardView;

const snapshot = (cards: CardView[]): BoardSnapshot => ({
  board: {
    id: 'b1',
    name: 'Board',
    owner_id: 'u1',
    workspace_id: 'w1',
    created_at: '',
    updated_at: '',
    client_op: null,
    description: '',
    access_delegation: false,
    retired_at: null,
    retired_by: null,
  },
  lists: [
    {
      id: 'l1',
      board_id: 'b1',
      name: 'List',
      position: 1,
      created_at: '',
      client_op: null,
      deleted_at: null,
    } as unknown as ListRow,
  ],
  cards,
  revision: 3,
  myAccess: null,
  denied: false,
});

describe('decodeRtEnvelope', () => {
  it('decodes the RFC envelope', () => {
    expect(
      decodeRtEnvelope({ entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 7 }),
    ).toEqual({ entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' }, rev: 7 });
  });

  it('tolerates the payload nested one level under `payload`', () => {
    // The RFC flags realtime.send()'s client-side nesting as UNVERIFIED —
    // the spike confirms it; one level of nesting decodes either way.
    expect(decodeRtEnvelope({ payload: { entity: 'list', id: 'l1', op: 'delete' } })).toEqual({
      entity: 'list',
      id: 'l1',
      op: 'delete',
    });
  });

  it('returns null (a counted decode miss) for malformed payloads', () => {
    expect(decodeRtEnvelope(null)).toBeNull();
    expect(decodeRtEnvelope('nope')).toBeNull();
    expect(decodeRtEnvelope({})).toBeNull();
    expect(decodeRtEnvelope({ entity: 'card' })).toBeNull(); // no id
    expect(decodeRtEnvelope({ entity: 'card', id: 'c1', op: 'upsert' })).toBeNull(); // bad op
    expect(decodeRtEnvelope({ entity: '', id: 'c1', op: 'update' })).toBeNull();
  });
});

describe('encodeRtEnvelope', () => {
  it('round-trips through the decoder (the trigger parity reference)', () => {
    const envelope = {
      entity: 'card',
      id: 'c1',
      op: 'update',
      row: { title: 'x' },
      rev: 2,
    } as const;
    expect(decodeRtEnvelope(JSON.parse(encodeRtEnvelope(envelope)))).toEqual(envelope);
  });

  it('measures payload bytes as UTF-8 JSON', () => {
    expect(envelopeBytes({ entity: 'card', id: 'c1', op: 'delete' })).toBe(
      new TextEncoder().encode(JSON.stringify({ entity: 'card', id: 'c1', op: 'delete' })).length,
    );
  });
});

describe('envelopeToFoldEvents', () => {
  it('translates a card row into the no-fetch card-row event', () => {
    const { events, known } = envelopeToFoldEvents({
      entity: 'card',
      id: 'c1',
      op: 'update',
      row: { id: 'c1', title: 'Renamed' },
    });
    expect(known).toBe(true);
    expect(events).toEqual([{ kind: 'card-row', row: { id: 'c1', title: 'Renamed' } }]);
  });

  it('translates card delete by id', () => {
    expect(envelopeToFoldEvents({ entity: 'card', id: 'c9', op: 'delete' }).events).toEqual([
      { kind: 'card-delete', id: 'c9' },
    ]);
  });

  it('maps a soft-deleted list to list-hide (#268)', () => {
    const { events } = envelopeToFoldEvents({
      entity: 'list',
      id: 'l1',
      op: 'update',
      row: { id: 'l1', deleted_at: '2026-12-05T00:00:00Z' },
    });
    expect(events).toEqual([{ kind: 'list-hide', id: 'l1' }]);
  });

  it('resolves a card_tag attach through the vocabulary', () => {
    const { events } = envelopeToFoldEvents(
      { entity: 'card_tag', id: 'j1', op: 'insert', row: { card_id: 'c1', tag_id: 't1' } },
      (tagId) => (tagId === 't1' ? 'Bug' : undefined),
    );
    expect(events).toEqual([
      { kind: 'card-tag-attach', cardId: 'c1', tag: { id: 't1', name: 'Bug' } },
    ]);
  });

  it('degrades an unresolvable attach to a touch (the server-stream rule)', () => {
    const { events } = envelopeToFoldEvents({
      entity: 'card_tag',
      id: 'j1',
      op: 'insert',
      row: { card_id: 'c1', tag_id: 'tX' },
    });
    expect(events).toEqual([{ kind: 'card-touch', id: 'c1' }]);
  });

  it('folds assignees, counters, revisions and tags directly', () => {
    expect(
      envelopeToFoldEvents({
        entity: 'card_assignee',
        id: 'a1',
        op: 'insert',
        row: { card_id: 'c1', user_id: 'u2' },
      }).events,
    ).toEqual([{ kind: 'card-assignee-set', cardId: 'c1', userId: 'u2', assigned: true }]);
    expect(
      envelopeToFoldEvents({
        entity: 'card_counter',
        id: 'k1',
        op: 'update',
        row: { card_id: 'c1', comment_count: 4, last_comment_at: '2026-12-05T01:00:00Z' },
      }).events,
    ).toEqual([
      {
        kind: 'card-counter',
        cardId: 'c1',
        commentCount: 4,
        lastCommentAt: '2026-12-05T01:00:00Z',
      },
    ]);
    expect(
      envelopeToFoldEvents({ entity: 'revision', id: 'b1', op: 'update', row: { revision: 9 } })
        .events,
    ).toEqual([{ kind: 'revision', value: 9 }]);
    expect(
      envelopeToFoldEvents({
        entity: 'tag',
        id: 't1',
        op: 'update',
        row: { id: 't1', name: 'Renamed' },
      }).events,
    ).toEqual([{ kind: 'tag-upsert', row: { id: 't1', name: 'Renamed' } }]);
  });

  it('folds access-shaped entities to a full resync', () => {
    const { events } = envelopeToFoldEvents({
      entity: 'board_access',
      id: 'x1',
      op: 'update',
      row: { id: 'x1' },
    });
    expect(events).toEqual([{ kind: 'resync', trigger: 'access' }]);
  });

  it('marks unknown entities received-but-unfoldable', () => {
    const { events, known } = envelopeToFoldEvents({
      entity: 'something_new' as RtEntity,
      id: 'x',
      op: 'insert',
      row: {},
    });
    expect(known).toBe(false);
    expect(events).toEqual([]);
  });
});

describe('envelopeToOutcomes (the ADR payload table)', () => {
  it('decodes every entity in the ADR table, per its payload column', () => {
    // The board-side data plane folds into the existing vocabulary.
    expect(
      envelopeToOutcomes({ entity: 'list', id: 'l1', op: 'insert', row: { id: 'l1' } }, 'board'),
    ).toEqual({
      outcomes: [{ kind: 'fold', events: [{ kind: 'list-upsert', row: { id: 'l1' } }] }],
      known: true,
    });
    expect(
      envelopeToOutcomes({ entity: 'list', id: 'l1', op: 'delete' }, 'board').outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'list-delete', id: 'l1' }] }]);
    expect(
      envelopeToOutcomes({ entity: 'card', id: 'c1', op: 'update', row: { id: 'c1' } }, 'board')
        .outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'card-row', row: { id: 'c1' } }] }]);
    expect(
      envelopeToOutcomes(
        { entity: 'card_tag', id: 'j1', op: 'insert', row: { card_id: 'c1', tag_id: 't1' } },
        'board',
      ).outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'card-touch', id: 'c1' }] }]);
    expect(
      envelopeToOutcomes(
        { entity: 'card_assignee', id: 'a1', op: 'delete', row: { card_id: 'c1', user_id: 'u1' } },
        'board',
      ).outcomes,
    ).toEqual([
      {
        kind: 'fold',
        events: [{ kind: 'card-assignee-set', cardId: 'c1', userId: 'u1', assigned: false }],
      },
    ]);
    expect(
      envelopeToOutcomes(
        {
          entity: 'card_counter',
          id: 'k1',
          op: 'update',
          row: { card_id: 'c1', comment_count: 2 },
        },
        'board',
      ).outcomes,
    ).toEqual([
      {
        kind: 'fold',
        events: [{ kind: 'card-counter', cardId: 'c1', commentCount: 2, lastCommentAt: null }],
      },
    ]);
    expect(
      envelopeToOutcomes({ entity: 'revision', id: 'b1', op: 'update', rev: 9 }, 'board').outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'revision', value: 9 }] }]);

    // D2's five id-only tables: a notice, row or not.
    for (const entity of [
      'board',
      'board_access',
      'board_team_access',
      'workspace_invite',
      'notification',
    ] as const) {
      expect(envelopeToOutcomes({ entity, id: 'x1', op: 'update' }, 'board').outcomes).toEqual([
        { kind: 'notice', entity, id: 'x1', op: 'update' },
      ]);
      expect(envelopeToOutcomes({ entity, id: 'x1', op: 'update' }, 'workspace').known).toBe(true);
    }

    // The workspace-side full rows: the entity store's writers.
    for (const entity of ['event', 'team', 'workspace', 'workspace_member', 'profile'] as const) {
      const { outcomes, known } = envelopeToOutcomes(
        { entity, id: 'r1', op: 'insert', row: { id: 'r1' } },
        'workspace',
      );
      expect(known).toBe(true);
      expect(outcomes).toEqual([
        { kind: 'row', entity, id: 'r1', op: 'insert', row: { id: 'r1' } },
      ]);
    }

    // tag rides BOTH vocabularies: the fold's chip rewrite and the store row.
    const tag = envelopeToOutcomes(
      { entity: 'tag', id: 't1', op: 'update', row: { id: 't1', name: 'Renamed' } },
      'workspace',
    );
    expect(tag.outcomes).toEqual([
      { kind: 'fold', events: [{ kind: 'tag-upsert', row: { id: 't1', name: 'Renamed' } }] },
      { kind: 'row', entity: 'tag', id: 't1', op: 'update', row: { id: 't1', name: 'Renamed' } },
    ]);

    // team_member is the split case: a board page resyncs, the roster ingests.
    const roster = envelopeToOutcomes(
      { entity: 'team_member', id: 'tm1', op: 'update', row: { team_id: 't1', user_id: 'u1' } },
      'workspace',
    );
    expect(roster.outcomes).toEqual([
      {
        kind: 'row',
        entity: 'team_member',
        id: 'tm1',
        op: 'update',
        row: { team_id: 't1', user_id: 'u1' },
      },
    ]);
    expect(
      envelopeToOutcomes({ entity: 'team_member', id: 'tm1', op: 'update', row: {} }, 'board')
        .outcomes,
    ).toEqual([{ kind: 'fold', events: [{ kind: 'resync', trigger: 'access' }] }]);

    // The D6 feed-changed notice: id-less, a ping with no read.
    expect(envelopeToOutcomes({ entity: 'feed', op: 'update' }, 'workspace')).toEqual({
      outcomes: [{ kind: 'feed' }],
      known: true,
    });
  });

  it('counts unknown entities received-but-unfoldable, never thrown', () => {
    const { outcomes, known } = envelopeToOutcomes(
      { entity: 'later_card' as RtEntity, id: 'x', op: 'insert', row: {} },
      'board',
    );
    expect(known).toBe(false);
    expect(outcomes).toEqual([]);
  });

  it('requires id on every entity except the feed notice', () => {
    expect(decodeRtEnvelope({ entity: 'feed', op: 'update' })).toEqual({
      entity: 'feed',
      id: undefined,
      op: 'update',
    });
    expect(decodeRtEnvelope({ entity: 'notification', op: 'insert' })).toBeNull();
    expect(decodeRtEnvelope({ entity: 'notification', id: 'n1', op: 'insert' })).not.toBeNull();
  });
});

describe('the card-row fold (board-fold)', () => {
  it('applies a renamed row with no fetch, preserving the joins', () => {
    const draft = snapshot([
      card({ title: 'Card one', tags: [{ id: 't1', name: 'Bug' }], comment_count: 2 }),
    ]);
    // A real DB row payload: base columns only, no join fields at all.
    const {
      tags: _tags,
      assignees: _assignees,
      comment_count: _cc,
      last_comment_at: _lca,
      ...baseRow
    } = card();
    const plan = planFold([{ kind: 'card-row', row: { ...baseRow, title: 'Renamed' } }]);
    expect(plan.resync).toBe(false);
    expect(applyFold(draft, plan, [])).toBe(false);
    expect(draft.cards[0]!.title).toBe('Renamed');
    // The join columns the row payload doesn't carry kept their values.
    expect(draft.cards[0]!.tags).toEqual([{ id: 't1', name: 'Bug' }]);
    expect(draft.cards[0]!.comment_count).toBe(2);
  });

  it('admits a brand-new card with default joins, then folds its attach', () => {
    const draft = snapshot([card()]);
    const plan = planFold([
      { kind: 'card-row', row: card({ id: 'c2', title: 'New' }) },
      { kind: 'card-tag-attach', cardId: 'c2', tag: { id: 't1', name: 'Bug' } },
    ]);
    applyFold(draft, plan, []);
    expect(draft.cards.map((c) => c.id)).toEqual(['c1', 'c2']);
    expect(draft.cards[1]!.tags).toEqual([{ id: 't1', name: 'Bug' }]);
  });

  it('lets a delete win over a row in the same burst', () => {
    const draft = snapshot([card()]);
    const plan = planFold([
      { kind: 'card-row', row: card({ title: 'Renamed' }) },
      { kind: 'card-delete', id: 'c1' },
    ]);
    applyFold(draft, plan, []);
    expect(draft.cards).toEqual([]);
  });

  it('re-sorts a moved card', () => {
    const draft = snapshot([card({ id: 'c1', list_id: 'l1', position: 1 })]);
    draft.lists.push({ ...draft.lists[0], id: 'l2', name: 'Two', position: 2 });
    const plan = planFold([
      { kind: 'card-row', row: card({ id: 'c1', list_id: 'l2', position: 1 }) },
    ]);
    applyFold(draft, plan, []);
    expect(draft.cards[0]!.list_id).toBe('l2');
  });
});
