// The rt v2 SPIKE's typed broadcast envelope (card #133) — the payload
// the RFC locks (docs/rfcs/2026-12-realtime-transport-v2.md § Proposal):
//
//   { entity, id, op: 'insert'|'update'|'delete', row?, patch?, rev }
//
// sent by a database trigger via realtime.send(), one payload per changed
// row, the event name set to the op. THIS module is the browser half: the
// strict decoder (a malformed payload is dropped and counted, never
// thrown — the revision poll heals a dropped event) and the translation
// into the existing board fold's event vocabulary (board-fold.ts — the
// fold is pure and already unit-tested; the RFC calls this reuse its
// single biggest win).
//
// `encodeRtEnvelope` is the parity reference: the trigger (a later card —
// NO migration ships in this spike per the lane's constraints) must
// produce exactly this shape, and the usage page's loopback test uses it
// to exercise the decoder without the database side.
import type { CardRow, ListRow, BoardSummary } from '../boards';
import type { FoldEvent, TagRow } from '../board-fold';

export type RtOp = 'insert' | 'update' | 'delete';

/** The topic grammar's three kinds (ADR-0030): `board:<id>:<v>` and
 *  `workspace:<id>:<v>` carry the version suffix; `user:<uid>` is
 *  unversioned. The topic an envelope arrived on decides how access-shaped
 *  entities decode (a board page resyncs; the workspace roster ingests
 *  the row) — the transport passes it in. */
export type RtTopicKind = 'board' | 'workspace' | 'user';

/** Every entity in ADR-0030's payload table. The board-side rows decode
 *  into the fold vocabulary; the workspace-side rows carry the full row
 *  for the entity store's writers; the five narrower-than-topic tables
 *  (D2) ship id-only notices; the D6 feed-changed notice is id-less. */
export type RtEntity =
  | 'board'
  | 'list'
  | 'card'
  | 'tag'
  | 'card_tag'
  | 'card_assignee'
  | 'card_counter'
  | 'revision'
  | 'board_access'
  | 'board_team_access'
  | 'team_member'
  | 'event'
  | 'board_message'
  | 'card_comment'
  | 'team'
  | 'workspace'
  | 'workspace_member'
  | 'workspace_invite'
  | 'notification'
  | 'user_profile'
  | 'profile'
  /** A direct message or channel changed; `row` names the message at most. */
  | 'conversation'
  | 'feed';

/** D2's five tables: the payload is an id-only notice — the transport
 *  performs the ONE targeted RLS-scoped read (coalesced per burst). */
export type RtNoticeEntity =
  | 'board'
  | 'board_access'
  | 'board_team_access'
  | 'workspace_invite'
  | 'notification'
  | 'user_profile';

/** The RFC's envelope, as the client receives it. */
export type RtEnvelope = {
  entity: RtEntity;
  /** The row id. Required for every entity except the D6 feed-changed
   *  notice, which is id-less by design (the one stated envelope change,
   *  ADR-0030 § Envelope). */
  id?: string;
  op: RtOp;
  row?: Record<string, unknown>;
  patch?: Record<string, unknown>;
  /** The topic revision (board_revisions' cursor) — the catch-up key. */
  rev?: number;
};

const OPS: ReadonlySet<string> = new Set(['insert', 'update', 'delete']);

/**
 * Strict decode: null on anything that isn't the RFC's shape. The exact
 * client-side nesting of a realtime.send() payload is UNVERIFIED (the RFC
 * says so; the spike confirms it) — so a payload that carries the
 * envelope one level deep under `payload` also decodes, and anything else
 * returns null and counts as a decode miss (the instrument's row for
 * "the nesting differs from what we assumed").
 */
export function decodeRtEnvelope(raw: unknown): RtEnvelope | null {
  const candidate = asEnvelope(raw) ?? asEnvelope((raw as { payload?: unknown } | null)?.payload);
  return candidate;
}

function asEnvelope(raw: unknown): RtEnvelope | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const entity = value.entity;
  if (typeof entity !== 'string' || entity.length === 0) return null;
  // ADR-0030 § Envelope: every entity carries the row id EXCEPT the D6
  // feed-changed notice, which is id-less — the one stated decoder change.
  // The id is a uuid string on most rows, but `event` rows carry the
  // events table's bigint identity — a JSON NUMBER (0133's trigger sends
  // new.id whole). Both shapes decode: the number is stringified, so the
  // timeline's append-only log rides the same envelope contract.
  const rawId = value.id;
  const id =
    typeof rawId === 'string' && rawId.length > 0
      ? rawId
      : typeof rawId === 'number' && Number.isFinite(rawId)
        ? String(rawId)
        : undefined;
  if (entity !== 'feed' && id === undefined) return null;
  if (typeof value.op !== 'string' || !OPS.has(value.op)) return null;
  const envelope: RtEnvelope = {
    entity: entity as RtEntity,
    id,
    op: value.op as RtOp,
  };
  if (isRecord(value.row)) envelope.row = value.row;
  if (isRecord(value.patch)) envelope.patch = value.patch;
  if (typeof value.rev === 'number' && Number.isFinite(value.rev)) envelope.rev = value.rev;
  return envelope;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The canonical wire form — the trigger's parity reference and the
 *  loopback test's input. Byte count of this JSON is the payload metric. */
export function encodeRtEnvelope(envelope: RtEnvelope): string {
  return JSON.stringify(envelope);
}

/** The payload's byte size, the way the trigger's JSON travels. */
export function envelopeBytes(envelope: RtEnvelope): number {
  return new TextEncoder().encode(encodeRtEnvelope(envelope)).length;
}

/** A tag name resolver — the spike source's vocabulary (seeded from the
 *  initial snapshot, kept current by tag events), the browser twin of the
 *  server stream's tagNames map. */
export type TagNameOf = (tagId: string) => string | undefined;

/**
 * One envelope → the fold events it means. `known` is false for an
 * entity this spike doesn't fold (it still counts as received — the
 * message-rate row must see every message, known or not).
 */
export function envelopeToFoldEvents(
  envelope: RtEnvelope,
  tagNameOf?: TagNameOf,
): {
  events: FoldEvent[];
  known: boolean;
} {
  const { entity, op, row, patch } = envelope;
  const id = envelope.id ?? '';
  // Join rows read their columns off the row first, the patch second —
  // a DELETE's old record may arrive as either (REPLICA IDENTITY FULL).
  const source = row ?? patch ?? {};
  switch (entity) {
    case 'board': {
      if (op === 'delete')
        return { events: [{ kind: 'resync', trigger: 'board-delete' }], known: true };
      if (!row) return { events: [], known: true };
      return { events: [{ kind: 'board-row', row: row as unknown as BoardSummary }], known: true };
    }
    case 'list': {
      if (op === 'delete') return { events: [{ kind: 'list-delete', id }], known: true };
      if (!row) return { events: [], known: true };
      // The soft delete is an UPDATE that marks the row (#268) — hide it,
      // never resurrect the deleted row into the view.
      if (row.deleted_at)
        return { events: [{ kind: 'list-hide', id: String(row.id ?? id) }], known: true };
      return { events: [{ kind: 'list-upsert', row: row as unknown as ListRow }], known: true };
    }
    case 'card': {
      if (op === 'delete') return { events: [{ kind: 'card-delete', id }], known: true };
      if (!row) return { events: [], known: true };
      return { events: [{ kind: 'card-row', row: row as unknown as CardRow }], known: true };
    }
    case 'tag': {
      if (!row) return { events: [], known: true };
      // Tags are never deleted (the 0067 trigger) — upserts only.
      return { events: [{ kind: 'tag-upsert', row: row as unknown as TagRow }], known: true };
    }
    case 'card_tag': {
      // Same PK rule as card_assignee below: the id names the CARD.
      const cardId = String(source.card_id ?? id);
      // The pairing column comes from the row only — never from `id`
      // (that would detach a fabricated card_id-as-tag pairing).
      const tagId = String(source.tag_id ?? '');
      if (!cardId) return { events: [], known: true };
      if (!tagId) {
        // A rowless DELETE (an old-shape envelope in flight across the
        // 0137 deploy) carries only the card id: the fold cannot place
        // WHICH tag left, so it re-reads exactly this card's views —
        // the fold's small query, never a guessed detach, never a
        // full snapshot.
        if (op === 'delete') return { events: [{ kind: 'card-touch', id: cardId }], known: true };
        return { events: [], known: true };
      }
      if (op === 'delete')
        return { events: [{ kind: 'card-tag-detach', cardId, tagId }], known: true };
      const name = tagNameOf?.(tagId);
      // An unresolvable attach degrades to a touch — the server stream's
      // exact rule; the spike source turns a touch into a local resync
      // (there is no browser-side card fetch), so the vocabulary seeded
      // from the initial snapshot is what keeps attaches O(1).
      return {
        events: [
          name
            ? { kind: 'card-tag-attach', cardId, tag: { id: tagId, name } }
            : { kind: 'card-touch', id: cardId },
        ],
        known: true,
      };
    }
    case 'card_assignee': {
      // The envelope's id is the composite PK's leading column (card_id
      // — 0131), so a rowless delete still names its card.
      const cardId = String(source.card_id ?? id);
      const teamId = String(source.team_id ?? '');
      if (!cardId) return { events: [], known: true };
      if (!teamId) {
        // A rowless DELETE (an old-shape envelope in flight across the
        // 0137 deploy): the fold cannot place WHICH assignee left, so
        // it re-reads exactly this card's views — the fold's small
        // query, never a guessed removal, never a full snapshot.
        if (op === 'delete') return { events: [{ kind: 'card-touch', id: cardId }], known: true };
        return { events: [], known: true };
      }
      return {
        events: [{ kind: 'card-assignee-set', cardId, teamId, assigned: op !== 'delete' }],
        known: true,
      };
    }
    case 'card_counter': {
      const cardId = String(source.card_id ?? '');
      if (!cardId || source.comment_count === undefined) return { events: [], known: true };
      return {
        events: [
          {
            kind: 'card-counter',
            cardId,
            commentCount: Number(source.comment_count),
            lastCommentAt: (source.last_comment_at as string | null | undefined) ?? null,
          },
        ],
        known: true,
      };
    }
    case 'revision': {
      const value = Number(source.revision ?? envelope.rev ?? NaN);
      if (!Number.isFinite(value)) return { events: [], known: true };
      return { events: [{ kind: 'revision', value }], known: true };
    }
    // Visibility-shaping rows: only a full re-snapshot is correct — the
    // current boardStream folds these the same way.
    case 'board_access':
    case 'board_team_access':
    case 'team_member':
      return { events: [{ kind: 'resync', trigger: 'access' }], known: true };
    default:
      return { events: [], known: false };
  }
}
