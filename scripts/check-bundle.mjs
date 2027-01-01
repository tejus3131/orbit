#!/usr/bin/env node
// The bundle budget check (card #138): per-route initial JS, measured
// from the build output (dist/client). No budget is a budget that is
// always exceeded — so the table below is a ceiling with a number on
// it, and it only ever shrinks:
//   - a route over its budget → fail (split it first);
//   - a route comfortably under its budget → "shrink the table"
//     (lower the entry in the same PR that shrank it).
// The measurement is derived from the build output the way a browser
// sees it: the entry chunk's static import closure plus the route
// chunk's static import closure (dynamic imports and the chunks they
// pull are deliberately NOT initial JS — that is the point of lazy()).
// Run it after `pnpm build` (the quality workflow's client job does).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const DIST_ASSETS = 'dist/client/assets';
const ENTRY_PREFIX = 'virtual_solid-ssr-entry-client';

/** The routes with a first-load budget (gzip KiB). `/w/:id/tags/:tagId`
 *  is the tag hub; `/docs/mcp` is the docs route.
 *
 *  `/b/:boardId` 220 → 222 (#134 slice 3): the L2 entity store now
 *  carries the workspace roster too — members, teams, memberships and
 *  access normalize inside `ingestWorkspaceDetail`, which the BOARD
 *  route's own workspace sync runs on every durable merge (the store is
 *  one factory; there is no members-only slice to split out — the
 *  roster code is load-bearing here, not reachable-but-unused), and the
 *  workspace-ops guard keys moved to entity keys on the board's tag
 *  path as well. The store cannot go lazy: card faces and tag chips
 *  read it at first paint. Deliberate architecture cost, raised with
 *  its reason rather than padded silently.
 *  222 → 224 (#135): the entity cache's hydration join + the drawer/
 *  dashboard store reads (#134 slice 4) landed together at 222.0 —
 *  exactly on the line. Both costs are load-bearing first-paint reads
 *  (cache fill before the snapshot, store reads at paint); the measured
 *  222.0 is the honest number and 224 gives the ceiling breathing room
 *  without hiding future regressions.
 *
 *  `/w/:workspaceId/tags/:tagId` 205 → 207 (#291): the rt_v2_workspace
 *  gate is load-bearing at setup — the route reads the flag
 *  synchronously to branch its durable source and to pass the D6 feed
 *  ping ONLY when the flag is on (flag off the feed's own channel must
 *  still be created; A7 byte-identity) — so the flags snapshot graph
 *  (evaluate/provider/registry) joins the route's static closure. The
 *  v2 transport itself stays LAZY (dynamically imported, the /b/:boardId
 *  seam): its weight is not in this number. Measured 206.4; 207 is the
 *  ceiling with the reason recorded, not padding.
 *
 *  `/b/:boardId` 224 → 226 (#291): four more workspace surfaces (members,
 *  team, tags hub, search) now share the workspace-detail modules the
 *  board's own workspace sync statically imports — flags/snapshot (the
 *  rt_v2_workspace gate), offline-query (its read-through), and
 *  workspaces/queries (the snapshot read). Rolldown factors a module
 *  shared by multiple route chunks into a standalone chunk whose wrapper
 *  the route closure then counts: measured 224.4 vs preview's 223.6
 *  (3 extra wrapper chunks, +0.8 KiB). The shared code is load-bearing
 *  first-paint on every route that reads it — the alternatives measured
 *  and rejected: dynamic flag reads (rolldown still factors the shared
 *  graph — 224.4 unchanged), lazy-ing the shared modules (they are
 *  first-paint reads on every importer), a helper module for the gate
 *  (its own wrapper chunk — 224.9, worse). The v2 transport itself stays
 *  lazy throughout; this number carries only the factoring wrapper tax
 *  of honest code sharing.
 *
 *  `/` 210 → 211 (#292): the dashboard's rt v2 flag scaffolding rides
 *  the route chunk while the v2 graph itself stays lazy (the seam
 *  RT08/RT11 set, manifest minimized 12 → 8 dep strings): the v1 wire
 *  fallback, the soft-fail decision belt (an unreachable flags read
 *  must not reset the view after the cache seed paints — the offline
 *  face is A7-sacred) and the watch gate are load-bearing flag-off
 *  code, +0.4 KiB gz over base. CI's env-inlined band (the client job
 *  inlines different VITE_ var values than a local build) measures
 *  exactly 210.0 — on the line. The maintainer's explicit raise: the
 *  measured 210.0 is the honest number; 211 records it without
 *  padding. *
 *  #296 note: removing the rt_v2_* flags took the flags snapshot graph and
 *  the v1 fallbacks out of these closures. A local build measures `/` 210.1,
 *  `/b/:boardId` 218.5, `/w/:workspaceId/tags/:tagId` 203.9 (the two raised
 *  budgets above no longer need their headroom). They are left as they are
 *  here: CI's env-inlined band measures a little differently from a local
 *  build, so tightening them back (tags 205, board 224) is a follow-up
 *  once CI reports the post-#296 numbers.
 *
 *  `/docs/mcp` 204 → 206: the page carries the whole app frame, which gained
 *  channels and direct messages. Their lists, pages and dialogs are files of
 *  their own; what is left here is one icon and the addresses. Measured 204.4.
 *
 *  `/w/:workspaceId/tags/:tagId` 207 → 208: the same app frame. Its menu for
 *  a right-click now knows a file's address, its link and its download; the
 *  file viewer itself is a file of its own. Measured 207.1.
 */
export const BUDGETS = {
  '/': 211,
  '/b/:boardId': 226,
  '/w/:workspaceId/tags/:tagId': 208,
  '/docs/mcp': 206,
};

// Minified module graph: double-quoted specifiers are static imports
// (`import{a}from"./x.js"`, `import"./y.js"`, `export{a}from"./x.js"`);
// backticked `import(`./x.js`)` are dynamic and stay lazy.
const STATIC_RE = /(?:from|import)"([^"]+)"/g;
const DYNAMIC_ROUTE_RE = /build:\(\)=>\w+\(\(\)=>import\(`\.\/([^`]+)`\)[^{]*?,path:`([^`]+)`/g;

function readChunks() {
  if (!existsSync(DIST_ASSETS)) {
    console.error('check:bundle: no build output — run `pnpm build` first.');
    process.exit(1);
  }
  const chunks = new Map();
  for (const name of readdirSync(DIST_ASSETS)) {
    if (!name.endsWith('.js')) continue;
    const file = path.join(DIST_ASSETS, name);
    const code = readFileSync(file, 'utf8');
    chunks.set(name, {
      raw: code.length,
      gz: gzipSync(code).length,
      statics: [...code.matchAll(STATIC_RE)].map((m) => m[1]),
      code,
    });
  }
  if (chunks.size === 0) {
    console.error('check:bundle: no JS chunks found — run `pnpm build` first.');
    process.exit(1);
  }
  return chunks;
}

function entryChunkOf(chunks) {
  const name = [...chunks.keys()].find((n) => n.startsWith(ENTRY_PREFIX));
  if (!name) {
    console.error(`check:bundle: entry chunk (${ENTRY_PREFIX}*) not found.`);
    process.exit(1);
  }
  return name;
}

/** path → route chunk, from the file-routes table compiled into the
 *  entry chunk (`build:()=>…import(`./chunk.js`)…,path:`…`). */
export function routeChunksOf(chunks, entry) {
  const routes = new Map();
  const scan = (name) => {
    const chunk = chunks.get(name);
    if (!chunk) return;
    for (const match of chunk.code.matchAll(DYNAMIC_ROUTE_RE)) {
      routes.set(match[2], match[1]);
    }
  };
  scan(entry);
  for (const dep of chunks.get(entry).statics) scan(dep);
  return routes;
}

/** The static import closure of a chunk (itself included). Specifiers
 *  are relative ('./x.js'); the map is keyed by file name. */
export function closureOf(chunks, root) {
  const seen = new Set();
  const stack = [root];
  while (stack.length > 0) {
    const name = stack.pop();
    if (!name || seen.has(name) || !chunks.has(name)) continue;
    seen.add(name);
    for (const dep of chunks.get(name).statics) stack.push(dep.replace(/^\.\//, ''));
  }
  return seen;
}

export function initialFor(chunks, entry, routeChunk) {
  const files = closureOf(chunks, entry);
  if (routeChunk) for (const f of closureOf(chunks, routeChunk)) files.add(f);
  let raw = 0;
  let gz = 0;
  for (const f of files) {
    raw += chunks.get(f).raw;
    gz += chunks.get(f).gz;
  }
  return { files: [...files].sort(), raw, gz };
}

const chunks = readChunks();
const entry = entryChunkOf(chunks);
const routes = routeChunksOf(chunks, entry);

let failed = false;
for (const [routePath, budgetKiB] of Object.entries(BUDGETS)) {
  const routeChunk = routes.get(routePath);
  if (!routeChunk) {
    console.error(`check:bundle: route ${routePath} not found in the build output.`);
    failed = true;
    continue;
  }
  const { raw, gz, files } = initialFor(chunks, entry, routeChunk);
  const budget = Math.round(budgetKiB * 1024);
  const mark = gz <= budget ? 'ok' : 'OVER';
  if (gz > budget) failed = true;
  console.log(
    `${mark.padEnd(4)} ${routePath.padEnd(30)} ${(gz / 1024).toFixed(1).padStart(7)} KiB gz` +
      ` / ${(raw / 1024).toFixed(0).padStart(5)} KiB raw · budget ${budgetKiB} KiB · ${files.length} chunks`,
  );
  if (gz > budget) {
    for (const f of initialFor(chunks, entry, routeChunk).files) {
      console.log(`       ${f} (${(chunks.get(f).gz / 1024).toFixed(1)} KiB gz)`);
    }
  }
}

if (failed) process.exit(1);
