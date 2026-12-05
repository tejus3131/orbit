# L5 — Views

**Type:** Architecture  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-11-26  
**Last verified:** 2026-12-01  
**Describes:** target (Owns, May not, Rules, worked example) + current (Known violations)  
**Review trigger:** the view-layer boundary or component contract changes  
**Purpose:** The L5 contract: components, panels, routes, tokens.

Components, panels, routes, design tokens. The layer the UI redesign
lives in — this contract is what makes the redesign safe.

## Owns

- Components and panels (each its own module; heavy ones lazy chunks)
- Routes as composition: a route wires panels together, nothing more
- Design tokens ([`design-system.md`](../../standards/design-system.md), the ADR-16
  frozen layer — CSS custom properties that Tailwind 4 reads via `@theme`)
  and Tailwind classes
- Local UI state only: which tab is open, panel width, hover, composer
  drafts
- Perf marks on open paths (`perfStart`/`perfEnd` with budgets)

## May not

- Fetch. A component that calls a server function for data is a bug —
  it reads selectors (L2). The only permitted direct calls are
  user-triggered mutations through the sync engine (L3). Card #136
  landed the CI gate: `scripts/check-server-imports.mjs` (part of
  `pnpm lint`) resolves every component import to its declaration and
  fails on a `'use server'` body; its allow-list is the shrinking
  backlog of the per-area fix PRs.
- Hold server state. Duplicated entity copies in component signals are
  the bug class this layer exists to end.
- Append to routes. New UI becomes its own module (performance-rules 9).
  A route is a wiring file, not a place for panels; nothing adds to one.
- Show a spinner on a warm open (performance-rules 6). Skeletons only on
  the genuine cold path.

## Rules

1. **Selectors in, events out.** A component reads the store through
   selectors and emits intents (ops); it never touches transport or
   domain layers directly.
2. **Markdown chips resolve names from the store** — `renderMarkdown`
   context comes from selectors, so a rename re-renders every chip with
   zero refetch. No memo hacks to force rebuilds.
3. **Unbounded lists virtualize** (performance-rules 10).
4. **Every panel gets a perf mark and a budget**; PRs that touch a view's
   loading include before/after numbers (performance-rules 7).
5. **Feature flags gate redesign surfaces** (ADR-8, ADR-17): components
   read typed decisions from the request/client flag context; they never
   evaluate PostHog directly. New UI defaults to the existing surface.
   The evaluation, SSR, rollback, and developer-playground contract is in
   [`feature-flags-and-ui-playground.md`](../../standards/feature-flags-and-ui-playground.md).
6. **A route is a wiring file.** If a route grows a component, the
   component moves out. Target: no route file over ~300 lines.
7. **Every panel gets an error boundary (card #118).** Each independent
   region sits in a `PanelBoundary` with a stable `name`/`route` — one
   thrown error collapses that panel, never the page. The route and app
   boundaries exist exactly once (App.tsx); a component never mounts its
   own. The full contract is
   [errors.md → UI boundaries](../../standards/errors.md#ui-boundaries).

## Known violations

_Describes: current. Verified against the code on 2026-12-01._ The
sections above are the **target** contract. This table lists where today's
code breaks it, and the board card that fixes each one. A PR must not add
a row here. A PR that fixes one removes its row.

| Violation | Path | Fixing card |
| --- | --- | --- |
| Components fetch ("May not: fetch"): `CardDrawer` calls `getCardComments` and `getCardEvents`; `BoardChat` calls `getBoardChatSnapshot`; `TagInput` calls `findOrCreateTag`. | `src/components/board/card-drawer/comments.ts:62`, `:89`, `:127`; `src/components/board/card-drawer/timeline.ts:38`, `:86`; `src/components/board/BoardChat.tsx:133`; `src/components/board/TagInput.tsx:46` | #136 |
| Routes are not wiring files (rule 6, ~300 lines): `src/routes/index.tsx` 954, `src/routes/w/[workspaceId]/tags/[tagId].tsx` 627, `src/routes/w/[workspaceId]/t/[teamId].tsx` 583, `src/routes/docs/mcp.tsx` 532, and five more between 362 and 436 lines. (Card #137 fixed the members route: 1,363 → 300, panels in `src/components/members/`; the board route: 1,787 → 195, helpers + panels in `src/components/board/route/`; the profile route: 695 → 129, panels in `src/components/profile/`. The limit is now CI-enforced — `scripts/check-file-sizes.mjs`, part of `pnpm lint` — with today's offenders in a shrinking allow-list.) | `src/routes/` | #137 |
| Views hold server state ("May not"): the tag page keeps its feed in a component signal and re-fetches it on realtime pings. | `src/routes/w/[workspaceId]/tags/[tagId].tsx:195` | #136 |
| Hardcoded Tailwind palette classes instead of `--orb-*` tokens (ADR-16) in most views, the app shell included. | `src/App.tsx`, `src/routes/**`, `src/components/**` (46 files) | none yet (audit A-55) |

## Worked example — a tag chip (target: after Phase 1; true today for tag chips)

A chip component receives a tag id and reads `tagById(props.tagId)` — one
line. The rename lands in the store; the chip re-renders because its
selector changed. The chip has no idea how the name arrived. That is the
whole point.
