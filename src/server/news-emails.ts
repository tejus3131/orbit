// Sends an approved news email, a few people per call (0168, 0187, ADR-0042,
// ADR-0062). Two workflows call it until nobody is left. Nothing here decides
// who, what or when: the database hands out people for the text whose turn it is.
import { env } from 'virtual:solid-env/server';

import { brand } from '../lib/brand';
import { UNSUBSCRIBE } from '../lib/emails';
import { sendEvents } from './events';
import { serverLog } from './logger';
import { createSupabaseServiceClient } from './supabase';

const PER_CALL = 10;

type Text = { subject: string; html: string; plain: string };

const recorded = (ok: boolean, status: number | null, test: boolean) =>
  sendEvents([{ event: 'email_sent', properties: { kind: test ? 'test' : 'news', ok, status } }]);

async function send(to: string, text: Text, idempotencyKey: string, stop: string | null) {
  const link = stop ?? brand.url;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        from: env.RESEND_FROM,
        to: [to],
        reply_to: brand.contactEmail,
        subject: text.subject,
        html: text.html.replaceAll(UNSUBSCRIBE, link),
        text: text.plain.replaceAll(UNSUBSCRIBE, link),
        headers:
          stop && text.html.includes(UNSUBSCRIBE)
            ? {
                'List-Unsubscribe': `<${stop.replace('/unsubscribe/', '/api/emails/unsubscribe/')}>`,
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
              }
            : undefined,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    recorded(response.ok, response.status, stop === null);
    if (!response.ok) {
      serverLog('error', { code: `resend_${response.status}`, route: 'send-emails' });
    }
    // 422 is about this one address. The test copy got through, so another try
    // changes nothing, and the others must not wait for it.
    return response.ok || (stop !== null && response.status === 422);
  } catch {
    recorded(false, null, stop === null);
    serverLog('error', { code: 'resend_unreachable', route: 'send-emails' });
    return false;
  }
}

/** One call's worth, of the email whose turn it is unless one is named.
 *  `failed` asks the caller to stop and look. */
export async function sendNewsEmail(
  name: string | null,
): Promise<{ sent: number; failed: boolean }> {
  const nothing = { sent: 0, failed: false };
  if (!env.RESEND_API_KEY || !env.RESEND_FROM) return { sent: 0, failed: true };
  const db = createSupabaseServiceClient();
  let key = name;
  if (!key) {
    const { data: turn, error: turnError } = await db.rpc('news_email_turn');
    if (turnError) return { sent: 0, failed: true };
    if (!turn) return nothing;
    key = turn;
  }
  const { data: text, error: textError } = await db
    .from('news_emails')
    .select('subject, html, plain')
    .eq('key', key)
    .maybeSingle();
  if (textError) return { sent: 0, failed: true };
  if (!text) return nothing;

  const { data: test, error: testError } = await db.rpc('claim_news_email_test', { p_key: key });
  if (testError) return { sent: 0, failed: true };
  if (test) {
    const copy = { ...text, subject: `[Test] ${text.subject}` };
    const ok = await send(brand.contactEmail, copy, crypto.randomUUID(), null);
    // A copy nobody got is no copy: without one, the text can't be approved.
    if (!ok) await db.from('news_emails').update({ tested_at: null }).eq('key', key);
    return { sent: ok ? 1 : 0, failed: !ok };
  }

  const { data: people, error } = await db.rpc('claim_news_email', {
    p_key: key,
    p_limit: PER_CALL,
  });
  if (error) return { sent: 0, failed: true };
  let sent = 0;
  // One after the other: Resend allows a few calls per second.
  for (const person of people ?? []) {
    const stop = `${brand.url}/unsubscribe/${person.delivery_id}`;
    if (!(await send(person.address, text, person.delivery_id, stop))) {
      return { sent, failed: true };
    }
    await db.rpc('finish_news_email', { p_delivery: person.delivery_id });
    sent += 1;
  }
  return { sent, failed: false };
}
