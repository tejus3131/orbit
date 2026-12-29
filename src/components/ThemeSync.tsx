// The theme engine's client half: corrects any drift between the database
// and this device's cookie after hydration, follows OS preference changes
// while the choice is "system", and subscribes to our own profile row so a
// theme (or name/avatar) change on another device applies here instantly.
import { revalidate } from '@solidjs/router';
import { createEffect, createMemo, onSettled } from 'solid-js';

import type { MeProfile } from '../lib/auth';
import { applyPriorityColors } from '../lib/priority-colors';
import { browserClient } from '../lib/supabase-client';
import { applyTheme, parseTheme, readThemeCookieClient, watchSystemTheme } from '../lib/theme';
import { followAccount } from '../lib/theme-choice';

/** A notice is best effort (0139): one more read after the last one heard. */
const CONFIRM_MS = 2_000;
/** Coming back to the page reads the profile again, at most this often. */
const RETURN_MS = 5_000;

export function ThemeSync(props: { me: () => MeProfile | null }) {
  createEffect(
    () => props.me()?.priority_colors ?? false,
    (on) => applyPriorityColors(on),
  );
  // The account's theme, on the first load and each time it is read again.
  // Keyed on the read, not on its theme: the same answer again still counts
  // when this page moved on in between.
  createEffect(
    () => props.me(),
    (me) => {
      const theme = parseTheme(me?.theme);
      if (theme) followAccount(theme);
    },
  );
  // OS preference flips only matter while the choice is "system"; the cookie
  // mirrors the choice, signed in or not.
  onSettled(() => watchSystemTheme(() => applyTheme(readThemeCookieClient())));

  // Realtime: our own profile (rt v2, card #296). The personal topic's
  // id-only notice (0139) says "your profile changed" on any device; the
  // targeted read of our own row is the truth. A theme change applies
  // instantly; any profile change refreshes `me` (name/avatar in the nav).
  // Keyed on who is signed in: the profile can arrive after this mounts.
  // A memo, so reading the profile again does not end the watch.
  const myId = createMemo(() => props.me()?.id ?? null);
  createEffect(
    () => myId(),
    (id) => {
      const client = browserClient();
      if (!client || !id) return;
      let stopWatch: (() => void) | null = null;
      let disposed = false;
      let confirm: ReturnType<typeof setTimeout> | undefined;
      let readAt = Date.now();
      const read = () => {
        readAt = Date.now();
        void revalidate('me');
      };
      // My own workspace colours come with my workspaces.
      const readAll = () => {
        read();
        void revalidate('workspaces');
      };
      const onReturn = () => {
        if (document.visibilityState === 'visible' && Date.now() - readAt > RETURN_MS) read();
      };
      document.addEventListener('visibilitychange', onReturn);
      window.addEventListener('focus', onReturn);
      void (async () => {
        // The lazy chunk keeps the transport out of the shell's bundle.
        const { createUserWatch } = await import('../lib/rt/user-watch');
        if (disposed) return;
        const watch = createUserWatch({
          meId: () => id,
          onProfile: () => {
            clearTimeout(confirm);
            confirm = setTimeout(readAll, CONFIRM_MS);
            void (async () => {
              const { data } = await client
                .from('accounts')
                .select('theme')
                .eq('id', id)
                .maybeSingle();
              const theme = parseTheme(data?.theme);
              if (theme) followAccount(theme);
              readAll();
            })();
          },
        });
        stopWatch = () => watch.dispose();
        watch.sync();
      })();
      return () => {
        disposed = true;
        clearTimeout(confirm);
        document.removeEventListener('visibilitychange', onReturn);
        window.removeEventListener('focus', onReturn);
        stopWatch?.();
      };
    },
  );

  return null;
}
