// The switch for release and blog emails. Also turned off by the link in each of them.
import { Show, createEffect, createSignal } from 'solid-js';

import { getNewsEmails, setNewsEmails } from '../../lib/news-emails';
import { track } from '../../lib/telemetry';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Switch } from '../ui/Choice';
import { Section } from './Section';

export function NewsEmailsSection() {
  const offline = useOffline();
  const [on, setOn] = createSignal<boolean | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [failed, setFailed] = createSignal(false);

  createEffect(
    () => offline(),
    () => {
      void getNewsEmails()
        .then(setOn)
        .catch(() => undefined);
    },
  );

  const change = async (next: boolean) => {
    setOn(next);
    setBusy(true);
    setFailed(false);
    try {
      setOn(await setNewsEmails(next));
      track('setting_changed', { setting: 'news_emails', value: next });
    } catch {
      setOn(!next);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Email"
      hint={
        <>
          A short email when Orbit gets something new or has new posts on its blog. Sign-in links,
          invitations and changes to the terms or the privacy policy always come.
        </>
      }
    >
      <Show when={on() !== null}>
        <div class="flex flex-wrap items-center gap-orb-3">
          <Switch
            label="Email me what is new"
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
