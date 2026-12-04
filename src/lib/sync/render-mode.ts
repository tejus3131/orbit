// The engine's SSR context probe (#137's split moved it out of
// engine.ts — the file-size guard): the live-wire producers also run
// server-side, where this answers false so they keep streaming; only
// the document render needs "first value, then finish".
import { getRequestEvent, isServer } from '@solidjs/web';

/** True during a DOCUMENT render on the server (SSR). */
export function isDocumentRender(): boolean {
  if (!isServer) return false;
  const url = getRequestEvent()?.request.url ?? '';
  return !url.includes('/_server/');
}
