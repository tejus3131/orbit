// Save what someone agreed to, on their account (0175, ADR-0044).
import { getRequestEvent } from '@solidjs/web';

import { rememberRecorded } from '../server/recorded';
import { createSupabaseRequestClient } from '../server/supabase';
import { TERMS_VERSION } from './consent-rules';
import { orbitFromPostgrest } from './errors/catalogue';
import { requireUser } from './require-user';

export type ConsentAnswer = {
  /** True when they accepted the terms in force. */
  terms?: boolean;
  tracking?: boolean;
  place: 'welcome' | 'again' | 'settings';
};

export async function saveConsent(answer: ConsentAnswer): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new Error('You need to sign in first');
  const country = getRequestEvent()?.request.headers.get('cf-ipcountry') ?? '';
  const { error } = await supabase.rpc('save_consent', {
    // The version is ours to say, not the caller's.
    p_terms_version: (answer.terms === true ? TERMS_VERSION : null) as string,
    p_tracking: (typeof answer.tracking === 'boolean' ? answer.tracking : null) as boolean,
    p_place: answer.place,
    p_country: (/^[A-Z0-9]{2}$/.test(country) ? country : null) as string,
  });
  if (error) throw orbitFromPostgrest(error) ?? new Error('Could not save your answer. Try again.');
  if (typeof answer.tracking === 'boolean') rememberRecorded(user.id, answer.tracking);
  return true;
}
