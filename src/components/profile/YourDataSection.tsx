// Extracted from the profile route (card #137): the your-data panel —
// the machine-readable account export. A plain link to the export
// endpoint; offline it disables with the why beside it (#255).
import { createSignal } from 'solid-js';

import { showToast } from '../../lib/toasts';
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { buttonClass } from '../ui/Button';
import { Section } from './Section';

export function YourDataSection() {
  const offline = useOffline();
  const [busy, setBusy] = createSignal(false);
  // The browser says nothing while the server puts the file together, so the
  // page fetches it. Without scripts the link still downloads it.
  const download = async () => {
    if (offline() || busy()) return;
    setBusy(true);
    try {
      const response = await fetch('/api/account/export');
      if (!response.ok) throw new Error(`export: ${response.status}`);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        'export.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      showToast({ message: 'Your export is in your downloads' });
    } catch {
      showToast({ message: 'Could not make the export. Try again.', tone: 'danger' });
    }
    setBusy(false);
  };

  return (
    <Section
      title="Export"
      hint={
        <>
          A machine-readable copy of your account and content: profile, workspaces, boards, lists
          and cards (JSON).
        </>
      }
    >
      <div class="flex items-center gap-orb-3">
        <a
          href="/api/account/export"
          download
          aria-disabled={offline() ? 'true' : undefined}
          aria-busy={busy() ? 'true' : undefined}
          class={[
            buttonClass('secondary'),
            'aria-disabled:pointer-events-none aria-disabled:opacity-50',
          ]}
          onClick={(event) => {
            event.preventDefault();
            void download();
          }}
        >
          {busy() ? 'Preparing your export…' : 'Export my data'}
        </a>
        <OfflineNote />
      </div>
    </Section>
  );
}
