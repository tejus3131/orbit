// `mod+shift+8` as this person's keyboard shows it.
import { isMac } from '../../lib/commands/shortcuts';

const MAC: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥' };
const OTHER: Record<string, string> = { mod: 'Ctrl', shift: 'Shift', alt: 'Alt' };

export function keys(combination: string): string {
  const mac = isMac();
  return combination
    .split('+')
    .map((key) => (mac ? MAC : OTHER)[key] ?? key)
    .join(mac ? '' : '+');
}
