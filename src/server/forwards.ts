// Old addresses forward on the server (ADR-0036), so a link in an old email
// never renders a page that no longer exists. Temporary redirects: a cached
// permanent one could not be taken back.
import type { StartMiddleware } from '@solidjs/vite-plugin';

import { forwardAddress } from '../lib/nav/addresses';

export const forwards: StartMiddleware = (event, next) => {
  const { request } = event;
  if (request.method !== 'GET' && request.method !== 'HEAD') return next();
  const url = new URL(request.url);
  const target = forwardAddress(url.pathname, url.search);
  if (!target) return next();
  return new Response(null, { status: 302, headers: { Location: target } });
};
