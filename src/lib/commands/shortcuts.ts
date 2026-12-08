// Keys to commands. Single keys never fire while typing and can be turned off
// (WCAG 2.1.4); the switch is kept on this device.
import type { Command } from './registry';

const OFF_KEY = 'orb-shortcuts-off';
const SEQUENCE_MS = 1500;

export function singleKeysOff(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSingleKeysOff(off: boolean): void {
  try {
    if (off) localStorage.setItem(OFF_KEY, '1');
    else localStorage.removeItem(OFF_KEY);
  } catch {
    // blocked storage: the choice lasts only this visit
  }
}

function typing(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return !!element?.closest?.(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  );
}

export function createKeyMatcher(commands: () => Command[], now: () => number = Date.now) {
  let prefix: { key: string; at: number } | null = null;
  return (event: KeyboardEvent): Command | null => {
    if (event.defaultPrevented || event.repeat || event.altKey) return null;
    const key = event.key.toLowerCase();
    const list = commands();
    const find = (keys: string) => list.find((command) => command.keys === keys) ?? null;
    if (event.metaKey || event.ctrlKey) {
      // `⌘Z` in a text field stays the field's own undo.
      if (key === 'z' && typing(event.target)) return null;
      return event.shiftKey ? null : find(`mod+${key}`);
    }
    if (typing(event.target) || singleKeysOff()) return null;
    // An open dialog owns the keyboard.
    if ((event.target as HTMLElement | null)?.closest?.('dialog')) return null;
    if (prefix && now() - prefix.at < SEQUENCE_MS) {
      const command = find(`${prefix.key} ${key}`);
      prefix = null;
      if (command) return command;
    }
    if (list.some((command) => command.keys?.startsWith(`${key} `))) {
      prefix = { key, at: now() };
      return null;
    }
    return find(key);
  };
}

/** How a shortcut is written beside its command. */
export function keyLabel(keys: string, mac: boolean): string {
  if (keys.startsWith('mod+')) return `${mac ? '⌘' : 'Ctrl '}${keys.slice(4).toUpperCase()}`;
  return keys.toUpperCase();
}

export const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
