// Extracted from the board route (phase 6): a panel is its own module
// so the route stays a wiring file (L5 rule 6).
import { For, Show, createSignal, onSettled } from 'solid-js';

import { Icon } from '../ui/Icon';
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
  const [open, setOpen] = createSignal(false);
  let root: HTMLDivElement | undefined;

  onSettled(() => {
    // The click-away listener registers synchronously so onSettled can
    // return the cleanup (onCleanup is forbidden inside onSettled — the
    // throw took down the whole board page in dev).
    const onPointerDown = (event: MouseEvent) => {
      if (open() && root && !root.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    void getChatPref(props.scopeType, props.scopeId)
      .then((saved) => {
        setLevel(saved);
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => document.removeEventListener('mousedown', onPointerDown);
  });

  const current = () => level() ?? 'mentions_team';
  const pick = (next: ChatLevel | null) => {
    setLevel(next);
    track('setting_changed', { setting: `${props.scopeType}_chat_level`, value: next });
    void setChatPref(props.scopeType, props.scopeId, next).catch(() => {});
    setOpen(false);
  };

  return (
    <div ref={root} class="relative">
      <button
        type="button"
        title="Notification settings"
        aria-label="Notification settings"
        class={`rounded-orb-sm p-orb-1 hover:bg-orb-bg-2 ${
          level() === null ? 'text-orb-text-3' : 'text-orb-accent-text'
        }`}
        onClick={() => setOpen(!open())}
      >
        <Icon name="bell" />
      </button>
      <Show when={open()}>
        <div class="absolute right-0 top-full z-40 mt-1.5 w-60 rounded-orb-md border border-orb-line bg-orb-surface-2 p-1.5 shadow-orb-2">
          <p class="px-2 pb-1 text-orb-xs font-semibold uppercase tracking-wider text-orb-text-3">
            Notify me about
          </p>
          <For each={CHAT_LEVELS}>
            {(option) => (
              <button
                type="button"
                class={`flex w-full flex-col rounded-orb-sm px-2 py-1.5 text-left text-xs ${
                  current() === option.value ? 'bg-orb-sel text-orb-text' : 'hover:bg-orb-bg-2'
                }`}
                onClick={() => pick(option.value)}
              >
                <span class="font-medium">{option.label}</span>
                <span class="text-orb-xs text-orb-text-3">{option.hint}</span>
              </button>
            )}
          </For>
          <Show when={level() !== null && loaded()}>
            <button
              type="button"
              class="mt-0.5 w-full rounded-orb-sm px-2 py-1.5 text-left text-xs text-orb-text-3 hover:bg-orb-bg-2"
              onClick={() => pick(null)}
            >
              Reset to default
            </button>
          </Show>
          <p class="px-2 pt-1.5 text-orb-xs leading-snug text-orb-text-3">
            Mentions arrive as notifications; “all” activity is quiet — it lives in the bell’s Chat
            section.
          </p>
        </div>
      </Show>
    </div>
  );
}
