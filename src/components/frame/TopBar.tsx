// The top bar: about where you are right now. Back and forward on the left,
// search just left of the bell, which is far right (journeys: Where things
// live).
import { useLocation, useNavigate } from '@solidjs/router';
import { Loading, Show, createEffect, createSignal } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { isMac, keyLabel } from '../../lib/commands/shortcuts';
import { canGoBack } from '../../lib/nav/history';
import { parentOf } from '../../lib/nav/up';
import { NotificationBell } from '../NotificationBell';
import { OpFailuresTray } from '../OpFailuresTray';
import { IconButton } from '../ui/Button';
import { Icon } from '../ui/Icon';

export function TopBar(props: {
  me: () => MeProfile | null;
  workspaceId: () => string | null;
  onSearch: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  // History is the browser's, not the server's: filled in after mount.
  const [behind, setBehind] = createSignal(false);
  const [hint, setHint] = createSignal('');
  createEffect(
    () => location.pathname + location.search,
    () => {
      setBehind(canGoBack());
      setHint(keyLabel('mod+k', isMac()));
    },
  );
  const parent = () => parentOf(location.pathname, location.search, props.workspaceId());
  const back = () => {
    if (canGoBack()) window.history.back();
    else navigate(parent() ?? '/home');
  };

  return (
    <header class="flex h-12 shrink-0 items-center gap-orb-1 border-b border-orb-line bg-orb-bg px-orb-2">
      <Show when={behind() || parent()}>
        <IconButton icon="caret-left" label="Back" onClick={back} />
      </Show>
      <span class="hidden min-[600px]:contents">
        <IconButton icon="caret-right" label="Forward" onClick={() => window.history.forward()} />
      </span>
      <span class="flex-1" />
      <button
        type="button"
        class="flex min-h-8 items-center gap-orb-2 rounded-orb-sm border border-orb-line-2 bg-orb-surface px-orb-2 text-orb-md text-orb-text-3 hover:text-orb-text min-[600px]:w-64 pointer-coarse:min-h-11"
        onClick={() => props.onSearch()}
      >
        <Icon name="magnifying-glass" />
        <span class="flex-1 text-left max-[599px]:sr-only">Search or jump…</span>
        <kbd class="text-orb-xs pointer-coarse:hidden max-[599px]:hidden">{hint()}</kbd>
      </button>
      <Loading fallback={<span />}>
        <Show when={props.me()}>
          <OpFailuresTray />
          <NotificationBell />
        </Show>
      </Loading>
    </header>
  );
}
