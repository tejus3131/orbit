// The links Worker: one method, called by Orbit through a service binding.
// It has no fetch handler, so it cannot answer the internet even by mistake.
import { WorkerEntrypoint } from 'cloudflare:workers';

import { readPage, type PageWords } from './read';

export default class Links extends WorkerEntrypoint<{ OWN_ZONE: string }> {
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
