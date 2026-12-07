# UI data wiring — how a view reads the store and stays live

**Type:** Guide  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-27  
**Last verified:** 2026-12-07  
**Describes:** target (the wiring rules) + current (in force: the store
owns every entity, end to end)  
**Review trigger:** store or entity-wiring contract changes  
**Purpose:** How a view reads the store by id and stays live in one frame.

The how-to between the contracts: [`layers/l2-store.md`](./layers/l2-store.md)
(what the store owns) and [`layers/l5-views.md`](./layers/l5-views.md) (what a
view may do). Read both first. Every snippet here is illustrative and
self-contained — nothing in this doc points at a source file, because source
files change; the rules don't.

The failure mode this doc prevents is easy to recognize in a running app:
**one surface shows a change instantly while another surface shows it seconds
later, or only after a reload.** That split is never a rendering problem — it
means two surfaces read two copies of the same entity, and only one copy got
the update. Everything below exists to make that impossible.

The rule underneath it all:

> **A name lives in exactly one place — the store.** A view resolves it by
> id through a selector, at render time. If a component's data arrives as a
> copy, a change to the entity never reaches it, and the canonical test
> fails ("a one-row change updates every surface in one frame").

**Scope today:** the entity store carries tags, the `card_tags` join
links, and (card #134, phase 2) the card and list rows with the
membership index, the board rows, plus (slice 3) the workspace roster —
members, teams, team memberships and board access. The card surfaces
read it: a face resolves its row by id (`cardById`), the card drawer
resolves its open card the same way (store first; the threaded slice
answers only for a cold paint or a provisional temp-id row), a board
column resolves its membership through `cardsOfList`, the members page
resolves its roster through the workspace selectors
(`membersOfWorkspace`, `teamsOfWorkspace`, `teamMembersOf`), and the
dashboard resolves its board list through `boardsOfWorkspace` (the
view's provisional temp-id create rows ride along as the fallback). The
view keeps only its provisional (temp-id) rows, which the store cannot
have until the echo ingests them. The counters closed the card (#134,
final): each card's comment stats live on a `counterByCard` row (the
ADR-7 `card_counters` entity — deliberately not cached, the rationale
lives on the store's state field), the card faces' unseen badges derive
from it, and the per-device seen half of the badge stays in the seen
module (read state is not a server entity). What still reaches views as
snapshot slices: the drawer's board-wide reads (the `#` autocomplete,
the markdown context's card numbers and cross-board refs) — L2's
[Known violations](./layers/l2-store.md) table tracks them. The
rules below are the contract every UI PR is held to now, and they bind
each remaining entity the moment it joins
the
store.

**One live feed, one fold, one store.** How the feed arrives is a
transport detail the views never see: in the browser (ADR-0030, card
#289; the flags and the v1 producers were removed by #296) the board
engine's snapshots are built from the rt v2 board topic — the only live
path; the server render reads one `boardSeed` value — and the events
decode into the SAME fold vocabulary (`planFold`/
`applyFold`), merge through the SAME engine, and ingest the SAME store.
A view cannot tell which transport fed a frame, and no surface may
consume a second fold or a second copy of a row.

## Rule 1 — components read the store by id, never a props-threaded slice

The store's selectors are the only data API a component has (an entity's
`byId` selector, a scope's list selector — see L2). A workspace or board
detail slice passed down as a prop is a snapshot of the moment its stream
emitted — an entity change elsewhere lands in the store instantly but never
in that prop until a full re-snapshot, seconds or never.

**Banned shapes** (each is a real staleness bug waiting to ship):

```tsx
// a slice threaded as a prop — frozen at the re-snapshot that delivered it
const tag = props.tags.find((t) => t.id === id);
const member = props.members.find((m) => m.userId === id);
const name = detail()?.tags.find((t) => t.name === label);
// a markdown context built from a prop slice
{
  tags: props.tags;
} // every chip inside re-renders only on re-snapshot
```

**Right shape** — resolve by id at render time:

```tsx
const entities = useEntities(); // the store, via context
const name = () => entities.tagById(props.tagId)?.name ?? props.fallbackName ?? 'tag';
```

A prop may carry **ids and fallback text** (see rule 4). It may never carry
the vocabulary itself as the source of truth for names.

## Rule 2 — markdown contexts are built from selectors

Rich text (descriptions, comments, chat) renders through a context of
resolvable entities (members, tags, boards, cards). Build that context from
store reads so a rename re-renders the HTML with zero refetch (L5 rule 2).
The id list may come from a snapshot; the names must not:

```tsx
const markdownContext = () => ({
  // …
  tags: props.tagIds.map((id) => ({ id, name: entities.tagById(id)?.name })),
});
```

Reading the name inside the context is what tracks the store write. If
chips in rendered rich text stop updating live, a snapshot copy crept back
in.

## Rule 3 — name lookups go in tracked scopes, not plain helpers in flow callbacks

`<For>`/`<Show>`/`<Match>` children are owners, not tracking scopes. A plain
helper function called inside a list row's JSX can render once per row and
never again — its store reads never re-run, so renamed entities keep their
old names in that row forever. Two proven patterns:

1. **A component with an internal memo** — the chip resolves
   `entities.tagById(props.tagId)?.name` in a memo inside the component; the
   component re-renders when the store write lands. Prefer this for anything
   rendered per-row (timeline lines, chat chips, search hits).
2. **A re-slice memo derived from store reads** — the list's rows are
   rebuilt when a tracked name changes:

```tsx
const rows = createMemo(() => {
  void props.tagIds.map((id) => entities.tagById(id)?.name).join('|');
  return events().slice();
});
```

Never key a re-slice on `array.length` — a rename does not change the
length; it changes the names. A length-keyed rebuild silently never fires
for the exact case it exists for.

## Rule 4 — the presentational fallback (when a row carries an old name)

Event rows and serialized chips carry `{id, name}` snapshots written when
the event happened. Resolution is always: **store name first, snapshot name
as fallback** — never the reverse. The snapshot fallback covers rows that
arrived before the entity was ingested; once the store has the row, the
store wins forever.

```tsx
const label = entities.tagById(item.id)?.name ?? item.name ?? 'tag';
```

## Workspace surfaces: one durable stream, one flag-gated live topic

The members, team, tag and search surfaces read the workspace roster the
same way card faces read the store: their engine ingests every durable
landing into the entity store, and the views resolve rows by id. What keeps
those landings coming is a single live path per surface — never two:

- The v1 path: the workspace live stream re-runs the full workspace read
  when its channel moves. It is the default while the release flag is off.
- The v2 path (flag on): workspace-topic events fold into the same durable
  shape the stream already delivered, and the full read stops re-running
  per change. Full rows patch the fork; the five narrow tables arrive as
  id-only notices whose one targeted, RLS-scoped re-read answers them (a
  non-admin's read may answer nothing — the UI never assumes invite rows);
  the feed-changed notice carries no entity id and only pings the tag
  feed's existing debounced re-read; a revision gap triggers exactly one
  re-snapshot through the existing snapshot path.

The flag does not fork the vocabulary: both paths feed the same engine
folds and the same store, so flipping it changes where updates come from,
never what a view reads. A change behind a flag must not add a second
selector, a second store, or a second fold.

## URL state — what belongs where

Three homes for state, one each:

- **The URL** carries shareable open-state only — which card is open in
  the drawer (a deep link someone can paste). Nothing else.
- **The store** carries entities.
- **View-local signals** carry the rest: hover, drag in flight, transient
  UI. None of it is shareable, so none of it is addressable.

A card id in the URL is a pointer, not a copy: the drawer resolves it
through the same selector at render time (rule 1), so a renamed or moved
card updates the open drawer in one frame, and a stale URL resolves to
nothing instead of a frozen snapshot.

## Adding an entity to the store

New UI must never read a snapshot slice — so if the entity it needs is not
in the store yet, the store change lands FIRST, as its own data-layer PR,
before the UI that reads it. Per entity:

1. **Type + state entry** in the store, keyed by id.
2. **Identity-stable write path**: a merge that keeps unchanged rows'
   object identity and writes only changed rows. This is load-bearing —
   poll re-ingests and re-snapshots must not churn references, or every
   selector downstream re-runs for nothing.
3. **Ingest sites**: every durable emission that carries the entity feeds
   the write path (durable snapshots and typed row events). Two write
   sources max — L1 decode and L3 merge (L2 rule 2).
4. **Selectors**: `byId` and the scoped list (`membersOfWorkspace`,
   `teamsOfBoard`…), memoized, keyed by id (L2 rule 3).
5. **Cache key** `type:id` with LRU rank + TTL decided in the same PR
   (L2 rule 5, performance-rules 11).
6. **Convert the surfaces** that read the old slices, citing this doc, and
   delete the now-dead prop threading.
7. **Proof**: rename the entity in one tab and watch every surface update
   in one frame — the canonical test, run by hand before the PR.

## Self-check before every UI PR

```bash
# snapshot-copy reads — review every hit; only event handlers and
# rule-4 fallbacks are acceptable
rg -n "props\.(tags|members|teams|crossCards)\.(find|filter|some|map)" src/components src/routes
rg -n "detail\(\)?\.(tags|members|teams)\.(find|filter|some)" src/routes src/components
```

Then run the canonical test by hand: change one row (rename a tag, a member,
a team), and confirm every surface that shows it updates in the same frame —
no spinner, no refetch, no stale chip.

This checklist is also step 4 of the PR prep skill
(`.agents/skills/pr-prep/SKILL.md`) — a UI PR that skips it comes back.
