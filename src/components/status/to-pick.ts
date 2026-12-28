// The statuses the dialog offers while its field is empty.
import type { MyStatus, StatusPreset } from '../../lib/status';

export const SUGGESTED: readonly StatusPreset[] = [
  { emoji: '📅', label: 'In a meeting', dnd: false, after: '60' },
  { emoji: '🚆', label: 'Commuting', dnd: false, after: '30' },
  { emoji: '🎯', label: 'Focusing', dnd: true, after: '60' },
  { emoji: '🤒', label: 'Off sick', dnd: false, after: 'today' },
  { emoji: '🏠', label: 'Working from home', dnd: false, after: 'today' },
  { emoji: '🌴', label: 'On holiday', dnd: false, after: '' },
];

type Item = { status: StatusPreset; /** Its place among the saved ones. */ index?: number };

const same = (a: StatusPreset, b: StatusPreset) => a.emoji === b.emoji && a.label === b.label;

/** The last three used, the saved ones newest first, then suggestions: each
 *  status once, and no empty group. */
export function groupsOf(
  mine: Pick<MyStatus, 'presets' | 'recents'> | null,
  suggested: readonly StatusPreset[],
): { title: string; items: Item[] }[] {
  const presets = mine?.presets ?? [];
  const recents = (mine?.recents ?? [])
    .filter((one) => !presets.some((other) => same(one, other)))
    .slice(0, 3);
  const shown = [...presets, ...recents];
  return [
    { title: 'Recent', items: recents.map((status) => ({ status })) },
    { title: 'Saved', items: presets.map((status, index) => ({ status, index })).reverse() },
    {
      title: 'Suggestions',
      items: suggested
        .filter((one) => !shown.some((other) => same(one, other)))
        .map((status) => ({ status })),
    },
  ].filter((group) => group.items.length > 0);
}
