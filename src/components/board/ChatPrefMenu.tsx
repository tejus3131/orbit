// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { createSignal, onSettled } from 'solid-js';

import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Popover';
import { track } from '../../lib/telemetry';
import { getChatPref, setChatPref, CHAT_LEVELS, type ChatLevel } from '../../lib/chat-prefs';

/**
 * The per-scope notification settings (Slack channel-notification style):
 * all messages / direct + team mentions / direct only / nothing. Shared
 * by the board chat header and the card drawer header.
 */
export function ChatPrefMenu(props: { scopeType: 'board' | 'card'; scopeId: string }) {
  const [level, setLevel] = createSignal<ChatLevel | null>(null);
  const [loaded, setLoaded] = createSignal(false);

  onSettled(() => {
    void getChatPref(props.scopeType, props.scopeId)
      .then((saved) => {
        setLevel(saved);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  });

  const current = () => level() ?? 'mentions_team';
  const pick = (next: ChatLevel | null) => {
    setLevel(next);
    track('setting_changed', { setting: `${props.scopeType}_chat_level`, value: next });
    void setChatPref(props.scopeType, props.scopeId, next).catch(() => {});
  };

  return (
    <Menu
      variant="ghost"
      size="sm"
      label="Notification settings"
      button={
        <span class={level() === null ? '' : 'text-orb-text'}>
          <Icon name="dots-three" />
        </span>
      }
      title="Notify me about"
      note="“All” is quiet: it only shows under Chat in the bell."
      items={[
        ...CHAT_LEVELS.map((option) => ({
          label: option.label,
          hint: option.hint,
          checked: current() === option.value,
          onSelect: () => pick(option.value),
        })),
        ...(level() !== null && loaded()
          ? [{ label: 'Back to the usual', onSelect: () => pick(null) }]
          : []),
      ]}
    />
  );
}
