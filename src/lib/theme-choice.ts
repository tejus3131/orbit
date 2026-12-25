// The one way a theme is chosen, from any control. The choice shows at once
// here and in every open tab; the account copy follows, and is what other
// devices hear about (ThemeSync). Clicks are never refused while a save runs:
// the last one wins, and only what is still wanted is sent.
import { revalidate } from '@solidjs/router';
import { createSignal } from 'solid-js';

import { applyTheme, parseTheme, saveTheme, writeThemeCookie, type Theme } from './theme';

const [shown, setShown] = createSignal<Theme | null>(null);
/** What the last choice asks for, until the account has it. */
let wanted: Theme | null = null;
/** What the account holds, as far as this page knows. */
let kept: Theme = 'system';
let saving: Promise<void> | null = null;

/** The theme to mark as chosen; the account's until this page has its own. */
export const themeChoice = (account: string | null | undefined): Theme =>
  shown() ?? parseTheme(account) ?? 'system';

function show(theme: Theme): void {
  setShown(theme);
  applyTheme(theme);
  writeThemeCookie(theme);
}

/** Another tab is saving a click of its own until then, so what the account
 *  says is behind it. Bounded: that tab may close before it is done. */
let elsewhereUntil = 0;
const ELSEWHERE_MS = 10_000;

// Tabs of one browser share the cookie, so a tab cannot learn from it that
// another one changed the theme.
type TabNews = { theme: Theme; saved: boolean };
const tabs =
  typeof window === 'undefined' || typeof BroadcastChannel === 'undefined'
    ? null
    : new BroadcastChannel('orbit-theme');
const tell = (news: TabNews) => tabs?.postMessage(news);
if (tabs)
  tabs.onmessage = (event: MessageEvent<Partial<TabNews> | null>) => {
    const theme = parseTheme(event.data?.theme);
    if (!theme) return;
    const saved = event.data?.saved === true;
    if (saving) {
      // A click there is newer than ours still on its way, so ours ends on
      // it; what it saved before our click is not.
      if (saved) return;
      wanted = theme;
    } else {
      elsewhereUntil = saved ? 0 : Date.now() + ELSEWHERE_MS;
      if (saved) kept = theme;
    }
    show(theme);
  };

/** The account's theme arrived (first load, another device). A choice still
 *  on its way to the account is newer; once it lands, the account is read
 *  again and comes back here, so nothing said meanwhile is missed. */
export function followAccount(theme: Theme): void {
  if (saving || Date.now() < elsewhereUntil) return;
  kept = theme;
  show(theme);
}

async function save(): Promise<void> {
  try {
    // Always sent once: another tab or device may have changed the account
    // since this page last heard from it.
    let sending: Theme | null = null;
    while (wanted && wanted !== sending) {
      sending = wanted;
      await saveTheme(sending);
      kept = sending;
    }
    tell({ theme: kept, saved: true });
  } catch (error) {
    show(kept);
    tell({ theme: kept, saved: true });
    throw error;
  } finally {
    wanted = null;
    saving = null;
  }
  void revalidate('me');
}

/** Rejects when the account could not be reached; the theme is back then. */
export function chooseTheme(theme: Theme): Promise<void> {
  wanted = theme;
  elsewhereUntil = 0;
  show(theme);
  tell({ theme, saved: false });
  saving ??= save();
  return saving;
}
