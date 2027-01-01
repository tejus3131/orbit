// Open to anyone, on purpose: it sends only what the maintainer approved, in its
// turn and once per person, and says nothing about how many people that is
// (ADR-0042, ADR-0062). Without a name it goes on with the queue.
import type { APIEvent, APIHandler } from 'filesystem-routing/api';

import { sendNewsEmail } from '../../../server/news-emails';

export const POST: APIHandler = async (event: APIEvent) => {
  const key = new URL(event.request.url).searchParams.get('key');
  const { sent, failed } = await sendNewsEmail(key);
  return Response.json(
    { more: sent > 0, failed },
    { status: failed ? 502 : 200, headers: { 'cache-control': 'no-store' } },
  );
};
