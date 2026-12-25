// The theme engine's client half: corrects any drift between the database
// and this device's cookie after hydration, follows OS preference changes
// while the choice is "system", and subscribes to our own profile row so a
// theme (or name/avatar) change on another device applies here instantly.
import { revalidate } from '@solidjs/router';
import { createEffect, onSettled } from 'solid-js';
import { isServer } from '@solidjs/web';

import type { MeProfile } from '../lib/auth';
import { applyPriorityColors } from '../lib/priority-colors';
import { browserClient } from '../lib/supabase-client';
import {
  applyTheme,
  parseTheme,
  readThemeCookieClient,
  watchSystemTheme,
  writeThemeCookie,
} from '../lib/theme';

export function ThemeSync(props: { me: () => MeProfile | null }) {
  createEffect(
    () => props.me()?.priority_colors ?? false,
    (on) => applyPriorityColors(on),
  );
  onSettled(() => {
    if (isServer) return;

    // The effective choice: the database value once signed in, the cookie
    // otherwise (pre-hydration the inline head script already applied it).
    const choice = () => parseTheme(props.me()?.theme) ?? readThemeCookieClient();

    // Hydration correction: the DB is the source of truth. If this device's
    // cookie is stale (first sign-in here, or changed elsewhere while away),
    // apply the database theme and refresh the cookie.
    const profile = props.me();
    const dbTheme = profile ? parseTheme(profile.theme) : null;
    if (dbTheme && dbTheme !== readThemeCookieClient()) {
      applyTheme(dbTheme);
      writeThemeCookie(dbTheme);
    }

    // OS preference flips only matter while the choice is "system".
    const stopSystemWatcher = watchSystemTheme(() => applyTheme(choice()));

    // Realtime: our own profile (rt v2, card #296). The personal topic's
    // id-only notice (0139) says "your profile changed" on any device; the
    // targeted read of our own row is the truth. A theme change applies
    // instantly; any profile change refreshes `me` (name/avatar in the nav).
    let stopWatch: (() => void) | null = null;
    let disposed = false;
    const client = browserClient();
    if (client && profile) {
      void (async () => {
        // The lazy chunk keeps the transport out of the shell's bundle.
        const { createUserWatch } = await import('../lib/rt/user-watch');
        if (disposed) return;
        const watch = createUserWatch({
          meId: () => profile.id,
          onProfile: () => {
            void (async () => {
              const { data } = await client
                .from('accounts')
                .select('theme')
                .eq('id', profile.id)
                .maybeSingle();
              const theme = parseTheme((data as { theme?: string } | null)?.theme);
              if (theme && theme !== readThemeCookieClient()) {
                applyTheme(theme);
                writeThemeCookie(theme);
              }
              revalidate('me');
            })();
          },
        });
        stopWatch = () => watch.dispose();
        watch.sync();
      })();
    }

    return () => {
      disposed = true;
      stopSystemWatcher();
      stopWatch?.();
    };
  });

  return null;
}
