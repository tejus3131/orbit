// The install card's rendered affordance — its own lazy chunk (perf
// rule 9). The engagement state it reads lives in `InstallCard.tsx`
// (the statically-imported core); this module holds only the markup and
// the prompt/dismiss interactions. The copy never promises persistence:
// `navigator.storage.persist()` can be denied (Chromium heuristics), so
// "keep your boards safe" is the honest framing, never "guaranteed
// offline storage".
import { Show, createSignal, onSettled } from 'solid-js';
import { isServer } from '@solidjs/web';

import { captureInstallChoice } from '../lib/telemetry';
import { isOnline } from '../lib/offline-state';
import {
  DISMISS_KEY,
  addEngagementListener,
  installAvailable,
  takeCapturedPrompt,
} from './InstallCard';
import { Button } from './ui/Button';
import { Icon } from './ui/Icon';

export function InstallCardView() {
  const [available, setAvailable] = createSignal(installAvailable());
  // iOS has no beforeinstallprompt — the manual instructions ARE the
  // affordance there (the fallback content the PR body promises).
  const isIos = !isServer && /iPad|iPhone|iPod/.test(navigator.userAgent);
  const [showIosHelp, setShowIosHelp] = createSignal(isIos);
  const [installed, setInstalled] = createSignal(
    isServer
      ? false
      : matchMedia('(display-mode: standalone)').matches ||
          // iOS Safari's standalone marker
          (navigator as unknown as { standalone?: boolean }).standalone === true,
  );

  // Event-driven: the capture and the edit threshold both re-run
  // installAvailable() — no polling timer (the perf rules' budget). The
  // board route's op effect calls noteEngagementEdit, which re-arms the
  // card through the hook below. The cleanup is RETURNED, not registered
  // with onCleanup: inside onSettled that call is forbidden (it would
  // throw mid-settle and abort the settle pass for everything queued
  // behind it — the sync engines' stream start included).
  onSettled(() => {
    setAvailable(installAvailable());
    const rearm = () => setAvailable(installAvailable());
    const removeEngagement = addEngagementListener(rearm);
    const onInstalled = () => {
      setInstalled(true);
      setAvailable(false);
    };
    addEventListener('appinstalled', onInstalled);
    return () => {
      removeEngagement();
      removeEventListener('appinstalled', onInstalled);
    };
  });

  const install = async () => {
    const prompt = takeCapturedPrompt();
    if (!prompt) return;
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    captureInstallChoice(outcome === 'accepted');
    setAvailable(false);
  };

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
    captureInstallChoice(false, true);
    setAvailable(false);
  };

  return (
    <Show
      when={!installed() && available()}
      fallback={
        <Show when={!installed() && showIosHelp()}>
          <div class="rounded-orb-md border border-orb-line bg-orb-surface p-orb-4 text-orb-md">
            <p class="font-semibold">Add Orbit to your Home Screen</p>
            <p class="mt-orb-1 text-orb-text-2">
              Safari → Share → "Add to Home Screen". Boards you've opened keep working offline, and
              edits sync when you reconnect.
            </p>
          </div>
        </Show>
      }
    >
      <div class="fixed bottom-orb-4 right-orb-4 z-[55] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-orb-2 rounded-orb-md border border-orb-line bg-orb-surface-2 p-orb-4 text-orb-md text-orb-text shadow-orb-2">
        <p class="flex items-center gap-orb-2 font-semibold">
          <Icon name="device-mobile" />
          Install Orbit
        </p>
        <p class="text-orb-text-2">
          Keep your boards one tap away and working offline. Changes you make offline sync when
          you're back.
        </p>
        <div class="mt-orb-1 flex gap-orb-2">
          <Button size="sm" onClick={() => void install()}>
            Install
          </Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>
            Not now
          </Button>
        </div>
        <Show when={!isOnline()}>
          <p class="text-orb-sm text-orb-text-2">You're offline right now — installing can wait.</p>
        </Show>
      </div>
    </Show>
  );
}
