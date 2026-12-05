# Orbit error catalogue — the typed failure contract

**Type:** Reference  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-03  
**Last verified:** 2026-12-04  
**Describes:** current  
**Review trigger:** any change to the code set, `orb_raise`, or how errors cross to the UI or MCP  
**Purpose:** The fixed error-code set every domain failure raises with, and how it crosses DB → server fn → UI → MCP.

Errors used to be free-text strings: the UI matched exact wording
(`src/lib/boards/comments.ts` checked `error.message === 'comment not found or no
access'`), agents read whatever sentence a migration happened to write,
and renaming a message broke a client. Since 0097 the per-op and web-write
functions raise a **stable machine handle** plus the human text, and each
consumer picks the half it needs. Some database functions do not yet
([Not converted yet](#not-converted-yet)).

## The code set

The set is fixed — eight codes. Do not invent a ninth without an ADR;
if none fits, the request or the state is wrong, and a code is the wrong
fix.

| Code           | Meaning                                                                                                              | UI action                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `NOT_FOUND`    | The addressed row does not exist for this caller — already deleted, or never visible under RLS.                      | Show "not found", don't offer retry.                    |
| `FORBIDDEN`    | Your role cannot do this. A caller guard (acting as someone else), an owners/admins gate, a delegation refusal.      | Show the message; no connection can ever widen this.    |
| `OUT_OF_SCOPE` | Outside this connection's scope — the MCP token's workspace boundary (an account-only or A-scoped token touching B). | Tell the agent to ask the user to widen the connection. |
| `READ_ONLY`    | You only have VIEW access to the board.                                                                              | Point at asking for edit access.                        |
| `CONFLICT`     | The change collides with existing state (reserved; no SQL site yet).                                                 | Re-fetch, then decide.                                  |
| `VALIDATION`   | The request itself is malformed (bad cursor, bad enum, empty name, unknown op).                                      | Fix the request; retrying it unchanged fails again.     |
| `RATE_LIMITED` | Too many requests, too fast.                                                                                         | Retry after a pause — the only retryable code.          |
| `PRECONDITION` | A state the caller must change first (a list that still has open cards, an unresolved card).                         | Explain what to change; no retry.                       |

**`OUT_OF_SCOPE` and `FORBIDDEN` are distinct on purpose** — the first is
the _connection's_ boundary (the fix is widening the connection's
workspace scope), the second is the _user's_ role (no connection can
ever do it). Conflating them tells an agent to pester the user about
permissions when the fix is a scope change — or vice versa.

## The SQL contract

One raise site for everything — `public.orb_raise` (0097):

```sql
perform public.orb_raise(
  'PRECONDITION',                              -- the catalogue code
  'this list still has open cards — move or resolve them first',  -- the human text
  jsonb_build_object('entity', 'list'));       -- optional context
```

On the wire that is **errcode `P0001`, message `ORB_<CODE>`, DETAIL =
`{"code": …, "message": …, "entity"?: …, …}`**. The message is the
handle, the human text rides in the DETAIL json — logs and MCP results
keep the specifics, and nothing downstream ever string-matches again.

- The 0053 read-only family uses the code twin of the old helper:
  `orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), …)`.
  `mcp_write_code` returns `READ_ONLY` when the caller has VIEW access,
  `NOT_FOUND` otherwise — same predicate as `mcp_write_error`, never a
  trusted argument.
- Inside an `= 'view' then` pre-check the branch already proved VIEW
  access: raise `'READ_ONLY'` directly, not the helper.
- Guard order stays as it was (caller → existence → scope/op → write):
  the codes made the refusals distinguishable, not reordered.

## The TypeScript mirror

`src/lib/errors/catalogue.ts` is the client- and server-side parser:

- `orbitFromPostgrest(error)` — server fns call this on a supabase-js
  error; it returns a safe `OrbitError` for a catalogue raise (the human
  message from the detail) or `null` for anything else, so a network
  failure never masquerades as a code.
- `readOrbitError(cause)` — the UI reads a failure of any shape; the
  result carries `{code, message, detail, retryable}` and `message` is
  always human text, never the raw handle.
- `isRetryableCode(code)` — only `RATE_LIMITED`.

**The wire rule:** a failed server function carries only the error's
`name` and `message` to the browser (SolidStart serialises safe errors
as `{name, message}`; custom properties may not survive — the #230/#105
lesson). So `OrbitError.name` **is** the handle (`ORB_READ_ONLY`), the
message is the human text, and `errorCodeOf` recovers the code from any
of the three shapes (in-process property, wire `name`, raw handle
message).

### What the UI may show

- `friendlyError('…')` (`src/server/friendly.ts`) and `OrbitError` are
  the **only** messages that survive production sanitisation — whatever
  they carry is what users see.
- Never pass another error's `.message` through either: that is the raw
  provider/DB leak this catalogue exists to prevent. `scripts/check-errors.mjs`
  (part of `pnpm lint`) fails the build on it. Route DB failures through
  `orbitFromPostgrest`, or write literal copy.
- A plain `new Error(error.message)` stays permitted but never reaches
  the UI in production — the framework sanitises it to "Internal Server
  Error". Use it only where the user seeing the generic text is
  acceptable.

### The network's word (offline failures)

One classifier decides "this failure is the network's":
`isNetworkFailure(cause)` (`src/lib/errors/network.ts`). Every surface
that reports a failure asks it — never its own message matching:

- **What counts:** the device's combined verdict (`connectivity()` /
  `isOnline()`, `lib/offline-state.ts`), a rejected fetch (the
  `TypeError` every engine mints — "Failed to fetch", "Load failed",
  supabase-js's `AuthRetryableFetchError`), a failed dynamic import (a
  route chunk the network never delivered), and request timeouts
  (`AbortError` / `TimeoutError`).
- **Browser only:** while the server renders, the verdict is always
  false — a fetch that fails there is the server's outage, and it keeps
  its error page and 5xx status.
- **What never counts:** a server ANSWER. A catalogue raise, the
  no-session signal, or any status the server chose (4xx/5xx) is the
  server talking — calling it offline hides a real refusal behind a
  network excuse. `isServerAnswer` guards every arm.
- **What it shows:** the literal `OFFLINE_MESSAGE` — "You're offline"
  — the offline page's title, the panel reason line, and the
  failed-write reason's prefix. Raw transport text (the fetch
  `TypeError`) never reaches the UI: `errorMessage` returns the
  literal before its fallback arm, so every `errorMessage` caller
  (toasts, banners, the engine's `op.error`) inherits the verdict.
- **Where it lands:** `statusVariantForCause` maps a network failure to
  the `offline` StatusPage (client-only variant, no SSR status); the
  app boundary (`App.tsx`) covers the nav's session reads too, so the
  failure never escapes to the framework's bare "Uncaught Client
  Exception" face.
- `isTransportFailure(cause)` is the shape-only half (no device read)
  for callers that fold in their own connectivity verdict — the retry
  policy and the board outbox share it as their needle list.

### The failed-write surface (#121)

Every optimistic write that fails renders through two surfaces: the
page's toast stack (`FailureToasts`) and the app-header failures tray
(`op-failures.tsx` + `OpFailuresTray.tsx`), which lists unresolved
failures until they are retried, dismissed, or land, and survives
navigation (its owning route gone, the entry shows as reverted with
only Dismiss left). Both follow the same copy rules:

- **The title is the op's enqueue-time summary** — the registry's
  `describe()` (`describeBoardOp` / `describeWorkspaceOp`) names the
  entity and the action ("Couldn't rename card #12 'Fix login' → 'Fix
  sign-in'"), computed before the local apply while the view still
  holds the old values. A new op kind without a describer fails
  `op-failures.test.tsx`.
- **The reason line is the catalogue, or literal copy** — a catalogue
  failure shows its human text; a network failure shows the offline
  literal ("You're offline — the change was not saved"); an unknown
  failure (no code) shows generic copy, never the raw provider/DB
  message (`opReason`).
- **Retry is offered only when it can help** — an unknown failure
  (network, timeout) or `RATE_LIMITED`; a refusal the server will
  repeat shows only Dismiss (the reverted state stays).
- Offline-queued ops are pending, not failed: the outbox counts them as
  in-flight, and they never reach the failure surfaces.
- Telemetry for a failed write is `op_failed {op_kind, error_code}` —
  the summary and the reason are user content and never travel.

## The status pages

Full-page failures render `StatusPage` (`src/components/StatusPage.tsx`,
card #119) — one component, eight variants (401, 403, 404, 410, 429,
500, 503, offline), each a plain-language title, one sentence, ONE
primary action, a secondary link and an error ID slot. The bridge from
this catalogue lives in `src/lib/errors/status-variant.ts`:

- `statusVariantForCode(code)` — the page for a catalogue code. Only
  three codes have an honest page-level state: `NOT_FOUND` → 404,
  `FORBIDDEN` → 403, `RATE_LIMITED` → 429 (the retryable one, with a
  countdown). The op-level codes surface inside a working page; mapping
  them to a full page would pretend the whole app failed, so they
  return null and the caller keeps its inline handling.
- `statusVariantForCause(cause)` — the same, for any thrown value: the
  no-session failure (#105) reads as 401 first, then the catalogue.
- `VARIANT_HTTP_STATUS` — the SSR status each variant carries (offline
  is client-only: the service worker serves it without a server).

Wired: the 404 catch-all route (SSR 404), signed-out `/profile` (SSR
401, sign-in carries `next` via `src/lib/next-path.ts`), the denied
board (403 — with its live "Request access" action:
`requestSelfBoardAccess`, `src/lib/access.ts`, over the neutral
`self_request_board_access` SECURITY DEFINER op, migration `0109` — the
op replies identically whether the board is missing, the caller is
outside its workspace or the request was recorded, so the button's
"sent" state is all it can ever claim), and the app-level `<Errored>`
in `App.tsx`, which picks the variant from the thrown cause and 500s
with a Retry otherwise. Not wired yet: 410 (the denied snapshot doesn't
distinguish a removed board from no access), 429 at page level (rate
limits surface in toasts today), 503 (no maintenance gate exists).

## UI boundaries

Three tiers keep one thrown error from taking down a route (card #118):

| Tier     | Component                                                                       | Catches                                                                                | Face                                                                                      |
| -------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 1. panel | `PanelBoundary` (`src/components/PanelBoundary.tsx`)                            | anything thrown inside one panel — a read, a `live()` stream the panel pulls, a render | compact inline "Couldn't load X · Retry · Details" with the error ID + code under Details |
| 2. route | `RouteBoundary` (`src/components/RouteBoundary.tsx`), mounted once in `App.tsx` | route errors no panel caught                                                           | the branded status page with Retry / Go back / Copy error ID; the nav header stays        |
| 3. app   | the #119 `<Errored>` in `App.tsx`                                               | app chrome (flags, notification feed, banners)                                         | the matching status page with Reload                                                      |

Rules:

- **Every panel gets a boundary** — the review checklist item. The
  boundary takes a stable `name` (the panel) and `route` (the route), the
  vocabulary the perf marks already use; never a raw path with ids.
- **Errors from `live()` streams surface in the panel that reads them**,
  so a dead channel collapses one panel while the page stays; nothing
  adds a route-level catch around a stream.
- **The catalogue picks the face.** `NOT_FOUND` hides Retry (retrying a
  missing row fails again), `RATE_LIMITED` is the one retryable code, a
  status-level code keeps its status page. Only `friendlyError` /
  `OrbitError` text ever shows; a boundary never renders a raw
  `error.message`.
- **`AuthRequired` redirects to sign-in instead of rendering** — a dead
  session is a navigation, not an error face. Client-side the boundary
  redirects (the href carries `next` back); SSR renders the 401 page
  with its status, because a redirect mid-stream would lie about what
  shipped.
- **Offline is not an error.** A fetch failure while offline paints the
  cached data with the stale watermark (`SyncWatermark`), the offline
  banner, and the engine's status chip — a cached surface never swaps
  to a boundary face for losing the network.
- **Telemetry:** one `$exception` event per caught error (PostHog's
  exception shape minus the message — `panel`, `route`, `code`,
  `error_id`, `release`, and the sanitized frames — the SAME id the
  user sees, so a report and the event line up; never message text).
  All three tiers report through the same sanitiser
  (`src/lib/errors/report.ts`, card #122), which dedupes repeats within
  5 s and caps reports per load so a render loop cannot burn the
  quota; unhandled window errors/rejections report through it too
  (the unhandled mechanism + `source`). The taxonomy row is in
  [`observability.md`](../runbooks/observability.md).
- **The test seam:** `?fault=<panel>` makes that panel throw on its next
  settle, so tests prove the other panels stay interactive. It exists in
  dev builds and in the Playwright build (`E2E_FAULTS=1`, set only by
  `playwright.config.ts`). Both gates are build-time constants, `false` in
  deployed builds; `dev-fault.test.tsx` pins it.

## The MCP surface

`supabase/functions/mcp/http.ts` cannot import `src/` (the bundle-wide
rule, brand.json included), so it carries a
tiny local parser and formats a catalogue failure
for the agent as:

```
Error: ORB_READ_ONLY — Card: read-only — you only have VIEW access to this board. Reads work; …
```

Both halves matter: the handle lets agent harnesses key retry/permission
logic on the code, the human text tells the person using the agent what
to do. `RATE_LIMITED` is the one code the edge function raises itself
(the 429 on the JSON-RPC endpoint) — the DB never sees that request.

## Not converted yet

These still raise plain text, so their failures carry no code:

- The guard triggers: `check_card_list_board`, `guard_board_columns`,
  `guard_board_delete`, `guard_card_delete`, `guard_cards_board_immutable`,
  `guard_list_delete`, `guard_tag_delete`, `guard_team_delete`,
  `guard_workspace_delete`, `guard_workspace_id`.
- The event and mention loggers: `log_event`, `log_card_mentions`,
  `log_board_mentions`.

They back up checks that run earlier, or direct table writes. Convert one
when a consumer needs to act on its code.

## Adding a failure

1. Pick a code from the table above — don't invent one, don't reuse
   `FORBIDDEN` for a scope refusal (that's `OUT_OF_SCOPE`).
2. Raise through `orb_raise`, with the human message and (when it helps)
   an `entity` in the detail.
3. Assert the code in pgTAP: `throws_ok($$ … $$, 'P0001', 'ORB_<CODE>', …)`
   — and where the human text matters to a consumer, the detail.
4. The UI copy and the MCP result get it for free; only add client
   handling when the code needs an action (retry, "widen the
   connection").
