import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileRoutes } from 'filesystem-routing/vite';
import { routePathFromFile } from 'filesystem-routing';
import { defineConfig } from 'vitest/config';
import solid from '@solidjs/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

import { blogPlugin } from './vite-blog-plugin';
import { manifestPlugin } from './vite-manifest-plugin';

// The version identity baked into the app (card #218): the semver from
// package.json (the single source) and the deployed commit from the
// runner's GITHUB_SHA — 'dev' everywhere else (local dev, PR builds), the
// same fallback the VITE_RELEASE telemetry label uses. Read here at
// config load; `define` replaces the constants in every environment.
const pkgVersion = JSON.parse(
  readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'),
).version;
const commitSha = process.env.GITHUB_SHA ?? 'dev';

// The Cloudflare plugin runs the ssr environment in workerd during dev.
// Outbound websockets to loopback addresses are blocked in local workerd
// (miniflare), which Supabase Realtime needs — so `pnpm dev:node` drops
// the plugin for local dev and runs the SSR in Node instead. Builds keep
// the plugin regardless: `vite build` always emits the Workers artifact.
const edgeDev = process.env.DEV_EDGE !== '0' && !process.env.VITEST;

// The service worker is a classic script at a fixed URL (/sw.js), outside
// the app graph: it must not be hashed (the browser re-checks the same
// URL), must not import the app's modules, and must know the build's
// hashed asset list to precache. It is emitted AFTER the build by
// scripts/emit-sw.mjs (the 'build' script chains it) — not by a Vite
// plugin, because the Cloudflare plugin's buildApp override owns the
// build lifecycle and shared-plugin closeBundle hooks fire in the client
// environment only, before dist/server/server.js exists (the shell
// prerender needs the built handler). Dev serves public/sw.js as today
// (no precache — dev assets are unhashed and change constantly).

export default defineConfig({
  // The panel fault seam (card #118) in a built app: off in every build
  // except the Playwright one, which sets E2E_FAULTS (playwright.config.ts).
  // The version identity (card #218): package.json's semver + the
  // deployed sha (constants above), surfaced by src/lib/version.ts.
  define: {
    __E2E_FAULTS__: JSON.stringify(process.env.E2E_FAULTS === '1'),
    __APP_VERSION__: JSON.stringify(pkgVersion),
    __COMMIT_SHA__: JSON.stringify(commitSha),
  },
  // Turnkey streaming SSR: no index.html and no entry files — the plugin
  // generates the entries around src/App.tsx, wrapped in src/Document.tsx.
  // `vite build` emits client assets to dist/client and the request handler
  // to dist/server, plus the Node server (dist/server/node.js) `npm start` runs.
  plugins: [
    tailwindcss(),
    // The PWA manifest is emitted at build time from src/lib/brand.ts —
    // one source, no public/ copy to drift.
    manifestPlugin(),
    // content/blog/*.md → { meta, html } modules.
    blogPlugin(),
    // Cloudflare's plugin adopts Solid's `ssr` environment before solid()
    // claims it: dev runs the server build in workerd, and `vite build`
    // emits the Worker + assets wrangler deploys. No adapter layer.
    ...(edgeDev ? [cloudflare({ viteEnvironment: { name: 'ssr' } })] : []),
    solid({
      start: {
        middleware: './src/middleware.ts',
        // Emit dist/server/node.js: a ready-to-run Node server (static
        // assets + the handler). Other platforms import dist/server/server.js.
        nodeServer: true,
        // Typed env is on by convention: ./env.ts is probed automatically.
        // (Set the top-level `env: false` option to opt out.)
      },
      // Set to false for a static shell + API server: pages render on the
      // client while server functions, sessions, and API routes keep working.
      ssr: true,
      // Dev-only: capture control at /__solid/diagnostics (see AGENTS.md).
      diagnostics: true,
      // The serverSetup module runs in the handler graph before any dispatch:
      // it registers the router's single-flight collector.
      serverFunctions: { serverSetup: './src/server-config.ts' },
      // `extensions` makes @solidjs/vite-plugin also compile the `?pick=` route
      // modules the fileRoutes plugin emits (their ids end in a query string).
      extensions: ['.jsx', '.tsx'],
    }),
    // `httpMethods` also scans route modules for GET/POST/... exports (API
    // routes); handler modules never enter the client bundle.
    //
    // `toPath`: the scanner's glob skips dot-directories, so RFC 8414
    // well-known routes live in `src/routes/well-known/` and are mapped to
    // their real `/.well-known/...` paths here. Everything else keeps the
    // default page convention.
    fileRoutes({
      httpMethods: true,
      types: true,
      toPath: (routeFile) =>
        routeFile.startsWith('/well-known/')
          ? routePathFromFile(`/.well-known/${routeFile.slice('/well-known/'.length)}`)
          : routePathFromFile(routeFile),
    }),
  ],
  server: {
    port: 3000,
  },
  test: {
    globals: false,
    setupFiles: ['./vitest-setup.ts'],
    // Two projects because they need different halves of the framework:
    // component tests run in a DOM against the browser build, server-runtime
    // tests (the session suite) run in node against the real server build.
    projects: [
      {
        extends: true,
        test: {
          name: 'client',
          environment: 'jsdom',
          // Script tests (commit grammar, migration lint) are pure logic —
          // they run with the client project, no DOM needed.
          include: ['src/**/*.test.tsx', 'scripts/*.test.mjs'],
          alias: [
            // The plugin's env modules validate the WHOLE schema at module
            // load — including the required server vars, which a PR CI run
            // must never have (ADR-15). Client-project tests import both
            // halves (the flags runtime's snapshot reads the server module),
            // so both are stubbed with the same contract (live reads).
            {
              find: 'virtual:solid-env/client',
              replacement: fileURLToPath(new URL('./vitest-env-client-stub.ts', import.meta.url)),
            },
            {
              find: 'virtual:solid-env/server',
              replacement: fileURLToPath(new URL('./vitest-env-server-stub.ts', import.meta.url)),
            },
          ],
        },
      },
      {
        extends: true,
        test: {
          name: 'server',
          // environment:'node' projects get the server posture from the
          // plugin automatically (server conditions, framework inlined).
          environment: 'node',
          include: [
            'src/server/**/*.test.ts',
            'workers/**/*.test.ts',
            'src/lib/mcp-permissions.test.ts',
            'src/lib/brand.test.ts',
            'src/lib/next-path.test.ts',
            'src/lib/mcp-redirect.test.ts',
            'src/lib/offline-state.test.ts',
            'src/lib/use-offline.test.ts',
            'src/lib/search-query.test.ts',
            'src/lib/require-user.test.ts',
            'src/lib/auth.test.ts',
            'src/lib/push.test.ts',
            'src/lib/boards/search.test.ts',
            'src/lib/boards/paging.test.ts',
            'src/lib/boards/lists.test.ts',
            'src/lib/errors/status-variant.test.ts',
            'src/routes/**/*.test.ts',
          ],
          alias: [
            // Tests run outside the turnkey server: the plugin's env module
            // is stubbed with the same contract (live process.env reads).
            // The client half too — some server-project tests import lib
            // modules whose graph reaches the client env (ADR-15: the
            // schema's required vars must never be needed to run tests).
            {
              find: 'virtual:solid-env/client',
              replacement: fileURLToPath(new URL('./vitest-env-client-stub.ts', import.meta.url)),
            },
            {
              find: 'virtual:solid-env/server',
              replacement: fileURLToPath(new URL('./vitest-env-server-stub.ts', import.meta.url)),
            },
          ],
        },
      },
    ],
  },
  build: {
    target: 'esnext',
    assetsInlineLimit: 0,
    // Source maps for the CI upload (card #122): 'hidden' — .map files
    // are emitted for the deploy workflows' hog step (deploy-preview /
    // deploy-prod, between build and wrangler deploy) to inject chunk
    // metadata into and upload, but the `//# sourceMappingURL` comment
    // is NOT appended: a comment on every chunk pushed every route's
    // first load over its check-bundle ceiling (nothing fetches a
    // hidden map — it is an upload-only artifact).
    sourcemap: 'hidden',
  },
});
