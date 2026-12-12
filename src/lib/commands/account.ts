// What the palette does to your account: the same calls the screens make.
import { markInboxSeen } from '../notifications';
import { applyTheme, saveTheme, writeThemeCookie, type Theme } from '../theme';

/** Apply on this device first; the account copy follows. */
export function chooseTheme(theme: Theme): void {
  applyTheme(theme);
  writeThemeCookie(theme);
  void saveTheme(theme).catch(() => {});
}

export function markAllRead(): void {
  void markInboxSeen().catch(() => {});
}
