// Extracted from the profile route (card #137): the your-data panel —
// the machine-readable account export. A plain link to the export
// endpoint; offline it disables with the why beside it (#255).
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { buttonClass } from '../ui/Button';
import { Section } from './Section';

export function YourDataSection() {
  const offline = useOffline();

  return (
    <Section title="Export">
      <p class="mb-orb-3 text-orb-text-2">
        A machine-readable copy of your account and content: profile, workspaces, boards, lists and
        cards (JSON).
      </p>
      <div class="flex items-center gap-orb-3">
        <a
          href="/api/account/export"
          download
          aria-disabled={offline() ? 'true' : undefined}
          class={[
            buttonClass('secondary'),
            'aria-disabled:pointer-events-none aria-disabled:opacity-50',
          ]}
          onClick={(event) => {
            if (offline()) event.preventDefault();
          }}
        >
          Export my data
        </a>
        <OfflineNote />
      </div>
    </Section>
  );
}
