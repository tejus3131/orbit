// Your agent acts as you, so its work would otherwise reach everyone but
// you. On by default; the database decides who is told (0151).
import { Show, createEffect, createSignal } from 'solid-js';

import { getMyStatus, setAgentNotices } from '../../lib/status';
import { track } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Switch } from '../ui/Choice';
import { Section } from './Section';

export function AgentNoticesSection() {
  const offline = useOffline();
  const [on, setOn] = createSignal<boolean | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  createEffect(
    () => offline(),
    () => {
      void getMyStatus()
        .then((status) => setOn(status.agentNotices))
        .catch(() => undefined);
    },
  );

  const change = async (next: boolean) => {
    setOn(next);
    setBusy(true);
    setFailed(false);
    try {
      setOn((await setAgentNotices(next)).agentNotices);
      track('setting_changed', { setting: 'agent_notices', value: next });
    } catch {
      setOn(!next);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Your agents"
      hint={
        <>
          When an agent you connected comments, mentions you or assigns you a card, you hear about
          it as if a teammate had done it. Turned off, you still hear when one waits for your
          answer.
        </>
      }
    >
      <Show when={on() !== null}>
        <div class="flex flex-wrap items-center gap-orb-3">
          <Switch
            label="Notify me about what my agents do"
            checked={on() ?? true}
            disabled={busy() || offline()}
            onChange={(next) => void change(next)}
          />
          <OfflineNote />
        </div>
      </Show>
      <Show when={failed()}>
        <p role="alert" class="mt-orb-2 text-orb-danger">
          Couldn’t save that. Try again.
        </p>
      </Show>
    </Section>
  );
}
