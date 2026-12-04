// Emits dist/client/sw.js after `vite build` completes (run from the
// 'build' script: `vite build && node scripts/emit-sw.mjs`). Lives outside
// the Vite plugin graph because the Cloudflare plugin's buildApp override
// owns the build lifecycle: shared-plugin closeBundle hooks fire in the
// CLIENT environment only, which closes BEFORE the SSR environment writes
// dist/server/server.js — the shell prerender there found no handler and
// failed the whole build (the CI failure). After the full build both
// dist/client and dist/server are complete, so this script does the work
// with everything on disk.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { transformWithOxc } from 'vite';

const root = process.cwd();
const outDir = path.resolve(root, 'dist/client');
const swSource = path.resolve(root, 'src/sw.ts');
if (!existsSync(outDir)) {
  console.error('[emit-sw] dist/client missing — run vite build first');
  process.exit(1);
}
const serverEntry = path.resolve(root, 'dist/server/server.js');
if (!existsSync(serverEntry)) {
  console.error('[emit-sw] dist/server/server.js missing — the SSR build did not run');
  process.exit(1);
}
// Every emitted client asset (hashed filenames) + the shell documents.
const assets = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else assets.push(`/${path.relative(outDir, full).split(path.sep).join('/')}`);
  }
};
walk(outDir);
// The app shell document: the offline fallback for navigations is the app
// itself (the entity store rehydrates the board), so the precache needs a
// document for '/'. The build runs with SSR on — no static index.html is
// emitted — so this renders one through the built handler. #254 made the
// render SESSION-NEUTRAL: the x-orb-offline-shell header parks every
// session-dependent read (lib/offline-query.ts's shellRenderHold), so the
// streamed document carries the app chrome with loading placeholders and
// no me/workspaces/flags values — hydration on load re-runs those reads
// client-side, where the offline contract serves the saved copies.
//
// The handler validates server env at boot; the held reads never touch
// Supabase, so the local stack's URL with placeholder keys is exactly
// right — nothing in the shell document reads it.
process.env.SUPABASE_URL ??= 'http://127.0.0.1:54321';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'local-shell-placeholder-key-0123456789';
process.env.SUPABASE_SECRET_KEY ??= 'local-shell-placeholder-key-0123456789';
const { handleRequest } = await import(serverEntry);
const response = await handleRequest(
  new Request('http://localhost/', { headers: { 'x-orb-offline-shell': '1' } }),
  { renderMode: 'stream' },
);
// The holds never resolve, so the stream never ends: read it until it
// falls idle, then cancel — what flushed is the document (the head with
// the client entry, the nav skeleton, the loading placeholders).
let html = '';
{
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  await new Promise((resolve, reject) => {
    let idle;
    const finish = () => {
      clearTimeout(idle);
      reader.cancel().catch(() => {});
      resolve();
    };
    const pump = () => {
      reader.read().then(({ done, value }) => {
        if (done) return finish();
        html += decoder.decode(value, { stream: true });
        clearTimeout(idle);
        idle = setTimeout(finish, 300);
        pump();
      }, reject);
    };
    idle = setTimeout(finish, 300);
    pump();
  });
  html += decoder.decode();
}
if (!html.includes('<html')) throw new Error('handler returned no HTML document');
if (!html.includes('type="module"')) {
  // The client entry rides the head's closing tag — losing it means a
  // dead document (no hydration, no app).
  throw new Error('shell lost the client entry script');
}
// The neutrality contract, checked at build time: a session read that
// ANSWERED during the shell render would bake session state into the
// offline document. If this fires, a read escaped the shell hold.
for (const key of ['me', 'workspaces', 'flags']) {
  if (html.includes(`_$HY.r[${JSON.stringify(key)}]=`)) {
    throw new Error(`shell bakes the "${key}" read — it must hold under x-orb-offline-shell`);
  }
}
// The client's half of the same fact (lib/offline-query.ts's
// isShellDocument): this document holds no route, so hydration must not
// expect one.
if (!/<body[\s>]/.test(html)) throw new Error('shell has no <body> to mark');
html = html.replace(/<body(?=[\s>])/, '<body data-orb-shell=""');
// NOT index.html: the asset layer answers `/` with dist/client/index.html
// before the Worker runs, so every full load of `/` would get this
// neutral snapshot instead of a real render.
writeFileSync(path.join(outDir, '_shell.html'), html);
// Written after the walk — add it to the precache list directly, under
// its extensionless URL. The URL must answer 200 or the precache's
// addAll fails and the worker is discarded (no offline navigation at
// all): Cloudflare's asset layer serves `_shell.html` at `/_shell` (and
// 307s the `.html` form; a redirected response cannot answer a
// navigation), and the Node server has no such convention, so
// src/server/shell.ts serves the document there instead.
assets.push('/_shell');
const version = `assets-${Date.now().toString(36)}`;
const precache = assets.filter(
  (url) =>
    (url.startsWith('/assets/') ||
      // The app's own font (public/fonts), so offline text keeps its face.
      url.startsWith('/fonts/') ||
      url === '/offline.html' ||
      url === '/manifest.webmanifest' ||
      url === '/_shell') &&
    !url.endsWith('.map') &&
    // The build also emits pre-compressed .br/.gz twins (served by the
    // asset layer's content-encoding negotiation) — the SW fetches by
    // plain URL and gets the right encoding itself.
    !url.endsWith('.br') &&
    !url.endsWith('.gz'),
);
// Vite's own TypeScript transform (Oxc) — the same dependency the build
// already uses, no extra install. The SW source imports nothing, so a
// single-file transform is the whole compile.
const source = readFileSync(swSource, 'utf8')
  .replace('__FD_SW_VERSION__', version)
  // The source JSON.parses this literal, so it must stay a string.
  .replace("'__FD_PRECACHE_MANIFEST__'", JSON.stringify(JSON.stringify(precache)));
const result = await transformWithOxc(source, swSource, { target: 'es2020' });
// Served as /sw.js?v=<version>: the version query makes the controller's
// scriptURL self-identifying — the page's reload guard
// (src/lib/sw-update.ts) stores it and only skips a reload for a version
// it has already applied. The asset layer serves /sw.js regardless of
// query (max-age=0 via _headers).
// The page registers a CLASSIC worker, where any module syntax fails the
// whole script. The source ends with `export {}` so TypeScript scopes it
// as a module; drop that.
const code = result.code.replace(/^export \{\s*\};?[ \t]*$/m, '');
// Run its top level once, as the browser does at registration: a syntax
// or startup error fails the build instead of shipping a dead worker.
runInNewContext(
  code,
  { self: { addEventListener() {}, location: { origin: 'http://localhost' } }, URL },
  { filename: 'sw.js' },
);
writeFileSync(path.join(outDir, 'sw.js'), code);
writeFileSync(path.join(outDir, 'sw-version.txt'), version);
console.log(`[emit-sw] sw.js emitted — ${precache.length} precached URLs, version ${version}`);
