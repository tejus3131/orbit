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
          <div class="rounded-xl border border-neutral-200 bg-white p-3 text-xs dark:border-neutral-700 dark:bg-neutral-900">
            <p class="font-semibold">Add Orbit to your Home Screen</p>
            <p class="mt-1 text-neutral-500 dark:text-neutral-400">
              Safari → Share → "Add to Home Screen". Boards you've opened keep working offline, and
              edits sync when you reconnect.
            </p>
          </div>
        </Show>
      }
    >
      <div class="fixed bottom-4 right-4 z-[55] flex w-72 flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3 text-xs shadow-2xl dark:border-neutral-700 dark:bg-neutral-900">
        <p class="flex items-center gap-1.5 font-semibold">
          <Icon name="device-mobile" />
          Install Orbit
        </p>{' '}
        <p class="text-neutral-500 dark:text-neutral-400">
          Keep your boards one tap away and working offline. Changes you make offline sync when
          you're back.
        </p>
        <div class="flex gap-2">
          <button
            type="button"
            class="rounded-lg bg-orb-accent px-2.5 py-1.5 font-semibold text-orb-on-accent hover:bg-orb-accent-hover"
            onClick={() => void install()}
          >
            Install
          </button>
          <button
            type="button"
            class="rounded-lg px-2.5 py-1.5 font-medium text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 dark:text-neutral-300"
            onClick={dismiss}
          >
            Not now
          </button>
        </div>
        <Show when={!isOnline()}>
          <p class="text-[10px] text-neutral-400 dark:text-neutral-500">
            You're offline right now — installing can wait.
          </p>
        </Show>
      </div>
    </Show>
  );
}
