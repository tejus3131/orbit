// Cards tinted by their priority: a personal choice, off until turned on. The
// account holds it (0160), so it follows the person; <html> carries it, so
// app.css can tint every card without a card knowing; and this device keeps a
// copy for the pre-paint script (no-flash-script.ts), like the theme.
import { createSupabaseRequestClient } from '../server/supabase';
import { requireUser } from './require-user';

const KEY = 'orb-priority-colors';

export function applyPriorityColors(on: boolean): void {
  document.documentElement.toggleAttribute('data-priority-colors', on);
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // blocked storage: the account still says it on the next load
  }
}

export async function savePriorityColors(on: boolean): Promise<void> {
  'use server';
  const supabase = createSupabaseRequestClient();
  const user = await requireUser(supabase);
  if (!user) throw new Error('Sign in to save that');
  const { error } = await supabase
    .from('accounts')
    .update({ priority_colors: on === true })
    .eq('id', user.id);
  if (error) throw new Error('Could not save that');
}
