// Stops release emails, without signing in: the id in the link is the proof.
// Mail apps post here by themselves (RFC 8058); the page's button does too.
// Only POST changes anything, because scanners open every link in an email.
import type { APIEvent, APIHandler } from 'filesystem-routing/api';

import { createSupabaseServiceClient } from '../../../../server/supabase';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const POST: APIHandler = async (event: APIEvent) => {
  const id = String(event.params?.id ?? '');
  if (!UUID.test(id)) return new Response(null, { status: 404 });
  const { data: found, error } = await createSupabaseServiceClient().rpc('unsubscribe_news', {
    p_delivery: id,
  });
  if (error) return new Response(null, { status: 503 });
  const body = await event.request.text();
  if (body.includes('One-Click')) return new Response(null, { status: found ? 200 : 404 });
  const state = found ? 'done' : 'unknown';
  return new Response(null, {
    status: 303,
    headers: { Location: `/unsubscribe/${id}?state=${state}` },
  });
};
