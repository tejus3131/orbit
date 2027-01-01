// The links Worker: one method, called by Orbit through a service binding.
// It has no public address, and says 404 to anything but that method.
import { WorkerEntrypoint } from 'cloudflare:workers';

import { readPage, type PageWords } from './read';

export default class Links extends WorkerEntrypoint<{ OWN_ZONE: string }> {
  /** Cloudflare refuses a Worker without a handler (10068). This one looks at
   *  nothing and says nothing. */
  fetch(): Response {
    return new Response(null, { status: 404 });
  }

  /** What a public page says about itself; null when it says nothing, cannot
   *  be reached or may not be read. */
  async read(address: string): Promise<PageWords | null> {
    const started = Date.now();
    const { outcome, page } = await readPage(address, this.env.OWN_ZONE);
    // Never the address: it may be from a private conversation.
    // eslint-disable-next-line no-console -- this is the Worker's log
    console.log(JSON.stringify({ outcome, ms: Date.now() - started }));
    return page;
  }
}
