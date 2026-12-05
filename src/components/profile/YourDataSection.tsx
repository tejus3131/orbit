// Extracted from the profile route (card #137): the your-data panel —
// the machine-readable account export. A plain link to the export
// endpoint; offline it disables with the why beside it (#255).
import { useOffline } from '../../lib/use-offline';
import { OfflineNote } from '../OfflineNote';
import { Section } from './Section';

export function YourDataSection() {
  const offline = useOffline();

  return (
    <Section title="Your data">
      <p class="-mt-1 mb-3 text-sm text-neutral-500 dark:text-neutral-400">
        Download a machine-readable copy of your account and content — profile, workspaces, boards,
        lists, and cards (JSON). Deleting your account is in the danger zone below.
      </p>
      <div class="flex items-center gap-3">
        <a
          href="/api/account/export"
          download
          aria-disabled={offline() ? 'true' : undefined}
          class="w-fit rounded-lg border border-neutral-300 px-4 py-2 text-sm font-semibold hover:bg-neutral-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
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
