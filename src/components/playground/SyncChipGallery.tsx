// Extracted from the playground component registry (card #137): the
// SyncStatusChip + PendingBadge gallery page, including the watermarked
// chip. The registry stays a wiring file (L5 rule 6); the JSX is the
// registry's, verbatim.
import { createSignal, onSettled } from 'solid-js';

import { PendingBadge } from '../PendingBadge';
import { SyncStatusChip } from '../SyncStatusChip';
import { Row, ThemePair } from './GalleryParts';

export function SyncChipGallery() {
  return (
    <>
      <Row label="Every chip state — Synced / Syncing N… / Offline · N pending / N failed (opens the failures tray)">
        <SyncStatusChip
          pending={() => 0}
          failed={() => 0}
          connectivity={() => 'online'}
          onOpenFailures={() => {}}
        />
        <SyncStatusChip
          pending={() => 2}
          failed={() => 0}
          connectivity={() => 'online'}
          onOpenFailures={() => {}}
        />
        <SyncStatusChip
          pending={() => 3}
          failed={() => 0}
          connectivity={() => 'offline'}
          onOpenFailures={() => {}}
        />
        <SyncStatusChip
          pending={() => 0}
          failed={() => 2}
          connectivity={() => 'online'}
          onOpenFailures={() => {}}
        />
        <span class="text-orb-xs text-orb-text-3">
          display-only: on a board, the failed chip opens the real tray
        </span>
      </Row>
      <Row label="Synced with a watermark — the board header's real face (the stamp arrives on settle)">
        <WatermarkedChip />
      </Row>
      <Row label="Themes — light and dark hold the same chips">
        <ThemePair>
          {() => (
            <div class="flex flex-wrap items-center gap-2">
              <SyncStatusChip
                pending={() => 0}
                failed={() => 0}
                connectivity={() => 'online'}
                onOpenFailures={() => {}}
              />
              <SyncStatusChip
                pending={() => 1}
                failed={() => 0}
                connectivity={() => 'online'}
                onOpenFailures={() => {}}
              />
              <SyncStatusChip
                pending={() => 5}
                failed={() => 0}
                connectivity={() => 'offline'}
                onOpenFailures={() => {}}
              />
              <SyncStatusChip
                pending={() => 0}
                failed={() => 1}
                connectivity={() => 'online'}
                onOpenFailures={() => {}}
              />
            </div>
          )}
        </ThemePair>
      </Row>
      <Row label="PendingBadge — the per-item marker (card face, chat message, comment)">
        <div class="flex flex-col gap-2">
          <div class="relative w-full max-w-sm rounded-orb-md border border-orb-line bg-orb-bg-1 p-3 text-orb-md">
            A card whose move op is in flight
            <PendingBadge when class="absolute -top-2 right-2" />
          </div>
          <div class="flex items-center gap-2 text-orb-md">
            <span class="text-orb-text-3">You · 14:32</span>
            <PendingBadge when />
          </div>
          <div class="flex items-center gap-2 text-orb-md">
            <span class="text-orb-text-3">A synced row for contrast</span>
          </div>
        </div>
      </Row>
    </>
  );
}

/** The synced state with a watermark behind it: the board header's
 *  real face, seeded on settle so "Synced HH:MM" renders, not just the
 *  watermark-less "Synced". A fixture stamp, not the real module — the
 *  registry is in every route's initial closure, and boardless routes
 *  must not pay for lib/board-watermarks' bytes (#149, see its header
 *  note). */
function WatermarkedChip() {
  const [at, setAt] = createSignal<number | null>(null);
  onSettled(() => {
    setAt(Date.now());
  });
  return (
    <SyncStatusChip
      pending={() => 0}
      failed={() => 0}
      onOpenFailures={() => {}}
      watermark={{ at, onChange: () => () => {} }}
    />
  );
}
