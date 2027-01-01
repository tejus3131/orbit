// Tells the server that Orbit is in front of this person, on this device. While
// it is, no device gets a push: the page says it (src/server/push.ts). It lapses
// by itself, so a phone that dies says nothing wrong for long.
import { env } from 'virtual:solid-env/client';

import { browserClient } from './supabase-client';

/** How often it is said again. The database forgets after 20 seconds (0190). */
const AGAIN_MS = 12_000;
/** Nobody touched it for this long: the screen is on, the person is gone. */
const AWAY_MS = 3 * 60_000;

const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove'] as const;

export function tellInFront(): () => void {
  const page = crypto.randomUUID();
  let touched = Date.now();
  let told = 0;
  let token: string | null = null;

  const say = (here: boolean) => {
    if (!token) return;
    // `keepalive`: leaving the page does not stop it.
    void fetch(`${env.VITE_SUPABASE_URL}/rest/v1/rpc/set_in_front`, {
      method: 'POST',
      keepalive: true,
      headers: {
        apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY!,
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_page: page, p_here: here }),
    }).catch(() => {});
  };
  const inFront = () =>
    document.visibilityState === 'visible' && document.hasFocus() && Date.now() - touched < AWAY_MS;
  const check = async () => {
    if (!inFront()) {
      if (told) say(false);
      told = 0;
      return;
    }
    if (Date.now() - told < AGAIN_MS - 1000) return;
    told = Date.now();
    const session = await browserClient()?.auth.getSession();
    token = session?.data.session?.access_token ?? null;
    // Left while it was asked for.
    if (told) say(true);
  };
  const onTouch = () => {
    touched = Date.now();
    if (!told) void check();
  };
  const onChange = () => void check();
  const onLeave = () => {
    if (told) say(false);
    told = 0;
  };

  const timer = setInterval(onChange, AGAIN_MS);
  for (const name of TOUCHES) document.addEventListener(name, onTouch, { passive: true });
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener('focus', onTouch);
  window.addEventListener('blur', onChange);
  window.addEventListener('pagehide', onLeave);
  void check();
  return () => {
    clearInterval(timer);
    for (const name of TOUCHES) document.removeEventListener(name, onTouch);
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener('focus', onTouch);
    window.removeEventListener('blur', onChange);
    window.removeEventListener('pagehide', onLeave);
    onLeave();
  };
}
