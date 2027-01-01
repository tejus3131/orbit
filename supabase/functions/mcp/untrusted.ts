// Untrusted-content marking (card #109): the ONE shared place every
// successful tools/call result passes through, so no tool can ship
// user-authored text unmarked — a new tool is covered the moment its
// result reaches the choke point in http.ts.
//
// Design (ADR-0029): an ENVELOPE, not in-value decoration. The op-built
// result keeps every field name and every value byte-identical — agents
// already parse these fields by name and round-trip values — and the
// server adds sibling keys at the TOP level of the result:
//
//   untrusted_fields  — field names whose string values anywhere in
//                       this result are user-authored text
//   untrusted_objects — field names whose entire subtree (any depth,
//                       any key) is user-authored
//
// Not forgeable by content: the envelope is computed from the response
// STRUCTURE after the op has already embedded user text as quoted
// string values, and user content cannot reach the top level (the
// delete below keeps it that even for a future op that echoes a whole
// user-controlled object there). JSON escaping renders any imitation
// of the marker inert inside its string; the contract suite pins that
// with a value that tries (supabase/tests/mcp_contract/mod.ts).
//
// Extending: a new op returning user text under a NEW field name adds
// the name to a set below in the same PR, plus a case in the contract
// suite's untrusted group (docs/guides/add-a-mutation-or-mcp-op.md).
// Overmarking is the safe direction: when unsure, mark.

/** String fields users author: entity names/titles/descriptions, chat
 * and comment bodies, notification excerpts, search rows, profile and
 * status strings, and the display names denormalized onto results. */
const UNTRUSTED_TEXT_FIELDS = new Set([
  'name',
  'title',
  'description',
  // What a channel is about.
  'topic',
  'body',
  'display_name',
  'username',
  'email',
  'avatar_url',
  'emoji',
  'label',
  'work_start',
  'work_end',
  'actor_name',
  'subject_name',
  'subject_team_name',
  'card_title',
  'board_name',
  'invited_by_name',
  // Event-detail snapshots (get_card_events): from/to carry the old
  // and new title, description, priority, or list name a change moved
  // between; the created event snapshots the title and list name.
  'from',
  'to',
  'list',
  // A file's name, as it is written into a message.
  'reference',
  // Names on card briefs and messages.
  'tags',
  'assignees',
  'author_name',
  'created_by_name',
  'resolved_by_name',
  // The first line of a card's last comment, and the name a person gave
  // the connection that wrote something.
  'last_comment',
  'connection_name',
  // A card's links, its status line and the agents' notes.
  'url',
  // What was asked on a card and what was answered.
  'question',
  'choices',
  'recommended',
  'answer',
  'answered_by_name',
  'status_line',
  'line',
  'text',
]);

/** Whole-subtree fields: free-form jsonb a user can write in any shape
 * (RLS lets them own the row), so no fixed field name can cover it. */
const UNTRUSTED_OBJECT_FIELDS = new Set(['presets']);

/** Text, or a list of it (a card brief's tag names). */
const isText = (value: unknown): boolean =>
  typeof value === 'string' || (Array.isArray(value) && value.some((v) => typeof v === 'string'));

/** Collect the untrusted field names present in a result. A subtree
 * field covers everything below it, so it is not re-walked. */
function collect(value: unknown, fields: Set<string>, objects: Set<string>): void {
  if (Array.isArray(value)) {
    for (const entry of value) collect(entry, fields, objects);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (UNTRUSTED_OBJECT_FIELDS.has(key)) {
      if (entry !== null) objects.add(key);
      continue;
    }
    if (UNTRUSTED_TEXT_FIELDS.has(key) && isText(entry)) fields.add(key);
    collect(entry, fields, objects);
  }
}

/** The envelope the agent reads: sorted for determinism, the marker
 * keys first so they lead the pretty-printed result. */
export function markUntrustedContent(data: unknown): unknown {
  if (data === null || data === undefined) return data ?? null;
  const fields = new Set<string>();
  const objects = new Set<string>();
  collect(data, fields, objects);
  const envelope: Record<string, unknown> = { untrusted_fields: [...fields].sort() };
  if (objects.size > 0) envelope.untrusted_objects = [...objects].sort();
  // The ops build every top-level key themselves, so content can never
  // own these; the delete keeps that true even if a future op echoes a
  // user-controlled object at the top level — the marker always wins.
  const rest: Record<string, unknown> = { ...(data as Record<string, unknown>) };
  delete rest.untrusted_fields;
  delete rest.untrusted_objects;
  return { ...envelope, ...rest };
}
