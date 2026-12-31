// `mod+shift+8` as this person's keyboard shows it.

// Not from lib/commands: sharing that file would split it for every page.
const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);
const MAC: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥' };
const OTHER: Record<string, string> = { mod: 'Ctrl', shift: 'Shift', alt: 'Alt' };

export function keys(combination: string): string {
  const mac = isMac();
  return combination
    .split('+')
    .map((key) => (mac ? MAC : OTHER)[key] ?? key)
    .join(mac ? '' : '+');
}
