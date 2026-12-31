// The button on the closed page (ADR-0049): one more person wants Orbit in their
// country. It counts the country and nothing about the person.
import type { APIEvent, APIHandler } from 'filesystem-routing/api';

import { sendEvents } from '../../server/events';

export const POST: APIHandler = (event: APIEvent) => {
  const country = (event.locals as { closedCountry?: string }).closedCountry;
  if (country) sendEvents([{ event: 'country_wanted', properties: { country } }]);
  return new Response(null, {
    status: 303,
    headers: { Location: country ? '/?wish=counted' : '/', 'Cache-Control': 'private, no-store' },
  });
};
