// Whether Orbit emails me what is new (0168). Apart from the status, which
// every page loads: only one settings section needs this.
import { AuthRequiredError } from './auth-required';
import { orbitFromPostgrest } from './errors/catalogue';
import { requireUser } from './require-user';
import { createSupabaseRequestClient } from '../server/supabase';

async function readNewsEmails(): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { data, error } = await supabase.rpc('get_my_status');
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  return (data as { news_emails?: boolean } | null)?.news_emails ?? true;
}

async function writeNewsEmails(on: boolean): Promise<boolean> {
  'use server';
  const supabase = createSupabaseRequestClient();
  if (!(await requireUser(supabase))) throw new AuthRequiredError();
  const { error } = await supabase.rpc('set_news_emails', { p_on: on });
  if (error) throw orbitFromPostgrest(error) ?? new Error(error.message);
  return on;
}

export const getNewsEmails = () => readNewsEmails();
export const setNewsEmails = (on: boolean) => writeNewsEmails(on);
