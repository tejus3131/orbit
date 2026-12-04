// The shell document's URL (scripts/emit-sw.mjs precaches it, and the
// service worker's navigation fallback looks it up by this exact key —
// src/sw.ts). Cloudflare's asset layer serves `_shell.html` at `/_shell`
// by its html-serving convention (and 307s the `.html` form), so the
// Worker never sees this path in a deploy. The Node server has no such
// convention — its static layer serves files strictly by name — so
// without this middleware `/_shell` 404s there, the service worker's
// precache `addAll` fails at install, the worker is discarded, and the
// app runs with NO service worker: offline navigation can never paint
// from cache (the bug this middleware closes; found reproducing case 2
// against a production build).
import type { StartMiddleware } from '@solidjs/vite-plugin';

const SHELL_PATH = '/_shell';

/** The build-time shell document, relative to the built server module
 *  (dist/client/_shell.html), so the Node server finds it whatever the
 *  working directory is. It is only ever resolved INSIDE the handler:
 *  workerd leaves `import.meta.url` undefined, and a top-level
 *  `new URL()` throws there, which stops the whole Worker from starting.
 *  In a Cloudflare bundle the request falls through (the asset layer has
 *  already answered this path). */
const SHELL_FILE = '../client/_shell.html';

export const shellRoute: StartMiddleware = async (event, next) => {
  const url = new URL(event.request.url);
  if (url.pathname !== SHELL_PATH) return next();
  // The shell answers reads only — anything else is not this route's.
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  try {
    const { readFile } = await import('node:fs/promises');
    const html = await readFile(new URL(SHELL_FILE, import.meta.url), 'utf8');
    // The baseline + document security headers (CSP et al.) merge in via
    // event.response — securityHeaders runs earlier in the chain and the
    // framework folds its head into any response returned here.
    return new Response(html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        // Same discipline as the static layer's non-hashed files: the
        // document is per-build (its asset hashes change), so no
        // intermediate caching beyond revalidation.
        'cache-control': 'public, max-age=0, must-revalidate',
      },
    });
  } catch {
    // No build output (dev) or no filesystem (workerd): unchanged —
    // downstream renders the same 404 it would have without this.
    return next();
  }
};
