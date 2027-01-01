// The kinds of chip a text can hold, each stored as `[name](kind:id)`. A new
// kind is one more row here.
export type ReferenceKind =
  'team' | 'all' | 'tag' | 'card' | 'board' | 'message' | 'comment' | 'cite' | 'place';

export const REFERENCE_KINDS: Record<ReferenceKind, { prefix: string; chip: string }> = {
  team: { prefix: '@', chip: 'orb-chip orb-chip-user' },
  all: { prefix: '@', chip: 'orb-chip orb-chip-all' },
  tag: { prefix: '#', chip: 'orb-chip orb-chip-tag' },
  card: { prefix: '', chip: 'orb-chip orb-chip-card' },
  board: { prefix: '', chip: 'orb-chip orb-chip-card' },
  message: { prefix: '', chip: 'orb-chip orb-chip-card' },
  comment: { prefix: '', chip: 'orb-chip orb-chip-card' },
  /** `#12`, a card by its number. Stored without a link. */
  cite: { prefix: '#', chip: 'orb-chip orb-chip-card' },
  /** A conversation or a workspace. Stored as its address, and named for each
   *  reader when it is shown: a private name must not stand in the text. */
  place: { prefix: '', chip: 'orb-chip orb-chip-card' },
};

const HREF =
  /^(team|tag|card|board|message|comment|all):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|everyone)(?:\?[^\s)]*)?$/i;

/** The kind and id in `team:<uuid>`, or null for an ordinary address. */
export function referenceOf(href: string): { kind: ReferenceKind; id: string } | null {
  const match = HREF.exec(href);
  if (!match || (match[1] === 'all') !== (match[2] === 'everyone')) return null;
  return { kind: match[1] as ReferenceKind, id: match[2]! };
}
