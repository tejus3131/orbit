// Extracted from CardDrawer (card #137): the backlink anchors — a cited
// comment or description event scrolls to + flashes its row, switching
// tabs as needed. The hook is called once from the drawer; its effects
// keep the drawer as their owner (a pure move, no behaviour change).
import { createEffect } from 'solid-js';
import { useSearchParams } from '@solidjs/router';

import type { CardEventRow, CardView, CommentRow } from '../../../lib/boards';
import type { CardTab } from './types';

export function applyBacklinkAnchors({
  tab,
  setTab,
  comments,
  events,
  card,
}: {
  tab: () => CardTab;
  setTab: (tab: CardTab) => void;
  comments: () => CommentRow[];
  events: () => CardEventRow[];
  card: () => CardView | undefined;
}) {
  // The trail's links land somewhere concrete: a cited comment scrolls
  // to + flashes that comment; the description backlink lands on the
  // ACTIVITY tab at the card's latest description event (the diff that
  // shows WHERE the citation lives — not the description body itself).
  const [drawerParams, setDrawerParams] = useSearchParams<{ comment?: string; event?: string }>();
  // The comment anchor arrives in two steps: the param switches the
  // drawer to the COMMENTS tab (the comment lives there), and the flash
  // effect scrolls + highlights once the row exists. Splitting them
  // keeps each effect's inputs free of its own writes.
  createEffect(
    () => drawerParams.comment ?? null,
    (commentId) => {
      if (commentId && tab() !== 'comments') setTab('comments');
    },
  );
  let anchoredComment: string | null = null;
  createEffect(
    // The card id rides along: switching cards with the SAME comment
    // count must still retry the anchor (the rows are new).
    () => [drawerParams.comment ?? null, comments().length, card()?.id, tab()] as const,
    ([commentId]) => {
      if (!commentId || anchoredComment === commentId) return;
      queueMicrotask(() => {
        const row = document.querySelector(`[data-comment-id="${commentId}"]`);
        if (!row) return; // the tab switch / comments load re-fires this effect
        anchoredComment = commentId;
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        row.classList.add('orb-chat-anchor');
        // The param clears from the timer — a write from the effect's own
        // apply would feed back into its inputs.
        setTimeout(() => {
          row.classList.remove('orb-chat-anchor');
          setDrawerParams({ comment: '' }, { replace: true });
        }, 2400);
      });
    },
  );
  // The description anchor follows the same two-step split as the comment
  // one: the param switches the drawer to the ACTIVITY tab (where the
  // trail lives), and the flash effect scrolls + highlights the card's
  // LATEST description event — re-queried after the switch, so it can
  // never hold a node the tab change detached.
  createEffect(
    () => drawerParams.event ?? null,
    (event) => {
      if (event === 'description' && tab() !== 'activity') setTab('activity');
    },
  );
  // The flash must survive the timeline RE-RENDERING: the first row it
  // lands on can be replaced moments later (card() resolves and Solid
  // recreates the rows). So the effect re-checks on every key change —
  // a live, flashing node stops it; a replaced (detached) one re-flashes
  // the current last row.
  let anchoredEventRow: Element | null = null;
  // The param leaving 'description' closes an anchor session — the next
  // one starts clean, even when it lands on the same card + same row.
  createEffect(
    () => drawerParams.event ?? null,
    (event) => {
      if (event !== 'description') anchoredEventRow = null;
    },
  );
  createEffect(
    // Same card-id keying as the comment anchor; the tab rides along so
    // the flash retries when the activity tab mounts its rows.
    () => [drawerParams.event ?? null, events().length, card()?.id, tab()] as const,
    ([event]) => {
      if (event !== 'description') return;
      if (anchoredEventRow?.isConnected && anchoredEventRow.classList.contains('orb-chat-anchor'))
        return;
      queueMicrotask(() => {
        const rows = document.querySelectorAll('[data-event-kind="description"]');
        const row = rows[rows.length - 1];
        if (!row) return; // the tab switch / events load re-fires this effect
        if (anchoredEventRow === row) return;
        anchoredEventRow?.classList.remove('orb-chat-anchor');
        anchoredEventRow = row;
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        row.classList.add('orb-chat-anchor');
        // A timer per anchor: each cleans up the row it flashed and
        // clears the param (idempotent when timers overlap). A
        // once-per-session flag never re-armed, so a later anchor's
        // highlight stuck forever — no flag.
        const target = row;
        setTimeout(() => {
          target.classList.remove('orb-chat-anchor');
          setDrawerParams({ event: '' }, { replace: true });
        }, 2400);
      });
    },
  );
}
