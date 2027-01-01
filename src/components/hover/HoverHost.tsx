// The one hover card of the app: the frame mounts it once, as its own file,
// and it finds what to show by itself (lib/hover-card.ts).
import { useLocation, useNavigate } from '@solidjs/router';
import { Show, createEffect, createMemo, createSignal } from 'solid-js';

import type { MeProfile } from '../../lib/auth';
import { useEntities } from '../../lib/entity-store';
import { createHoverCard, type HoverTarget } from '../../lib/hover-card';
import { createHoverReader, knownDetail, type HoverDetail } from '../../lib/hover-detail';
import { boardIn, panelOf, withPanel } from '../../lib/nav/panel';
import { writeTo } from '../conversations/write-to';
import { place } from '../ui/Popover';
import { HoverCard, hoverAddress, hoverName } from './HoverCard';

const GAP = 4;
/** What was in it stays while it leaves. */
const LEAVE_MS = 200;

type Read = { target: HoverTarget; detail: HoverDetail | null; done: boolean };

/** Known parts win over read ones: the store hears of a rename first. */
function joined(known: HoverDetail | null, read: HoverDetail | null): HoverDetail | null {
  if (!known || !read || known.kind !== read.kind) return known ?? read;
  return { ...read, ...known } as HoverDetail;
}

export default function HoverHost(props: {
  me: () => MeProfile | null;
  workspaceId: () => string | null;
}) {
  const entities = useEntities();
  const location = useLocation();
  const navigate = useNavigate();
  const read = createHoverReader();
  const ui = createHoverCard((target) => {
    // Asked early, so most cards open complete.
    read(target, props.workspaceId()).fresh.catch(() => {});
  });
  let card!: HTMLDivElement;
  /** What the card is about; it outlives `hover` for as long as it leaves. */
  const [target, setTarget] = createSignal<HoverTarget | null>(null);
  const [answer, setAnswer] = createSignal<Read | null>(null);

  createEffect(
    () => ui.hover(),
    (next) => {
      if (!next) {
        card.hidePopover?.();
        const timer = setTimeout(() => setTarget(null), LEAVE_MS);
        return () => clearTimeout(timer);
      }
      setTarget(next);
      setAnswer({ target: next, detail: null, done: false });
      let current = true;
      const { saved, fresh } = read(next, props.workspaceId());
      const take = (detail: HoverDetail | null, done: boolean) => {
        if (!current) return;
        setAnswer((held) =>
          held?.target !== next || (held.done && !done)
            ? held
            : { target: next, detail: detail ?? held.detail, done },
        );
      };
      void saved.then((detail) => detail && take(detail, false)).catch(() => {});
      // Unanswered (offline): what is saved is all there is.
      fresh.then(
        (detail) => take(detail, true),
        () => void saved.catch(() => null).then((detail) => take(detail, true)),
      );
      return () => {
        current = false;
      };
    },
  );

  const detail = createMemo(() => {
    const about = target();
    if (!about) return null;
    const held = answer();
    const got = held?.target === about ? held.detail : null;
    // A `#12` is found by its number; from then on the store knows the row.
    const known = knownDetail(
      entities,
      got?.kind === 'card' ? { ...about, id: got.id } : about,
      props.workspaceId(),
    );
    return joined(known, got);
  });
  /** Somebody else, in a workspace we share. */
  const message = () => {
    const it = detail();
    if (it?.kind !== 'person' || !it.personId || !it.workspaceId) return undefined;
    const me = props.me();
    if (!me || me.id === it.person.id) return undefined;
    const { personId, workspaceId } = it;
    return () => {
      ui.close();
      void writeTo(personId, workspaceId, (to) => navigate(to));
    };
  };
  const waiting = () => !!target() && !answer()?.done;

  // A card opens beside the page when its board is already here.
  const href = () => {
    const it = detail();
    if (!it) return '';
    if (it.kind === 'card') {
      const { pathname, search } = location;
      const here = [boardIn(pathname), panelOf(pathname, search)?.boardId];
      if (here.includes(it.boardId))
        return withPanel(pathname, search, it.boardId, { card: it.id });
    }
    return hoverAddress(it);
  };

  // Shown once there is something to say, and placed again only for another
  // name: what arrives later grows away from the chip, never moves the card.
  createEffect(
    () => (ui.hover() && ui.hover() === target() && detail() ? target() : null),
    (about) => {
      if (!about) return;
      const { style } = card;
      style.minHeight = '';
      style.maxHeight = '';
      style.bottom = '';
      card.showPopover?.();
      place(about.chip, card);
      const chip = about.chip.getBoundingClientRect();
      const above = style.transformOrigin.startsWith('bottom');
      if (above) {
        style.top = 'auto';
        style.bottom = `${window.innerHeight - chip.top + GAP}px`;
      }
      const room = above ? chip.top : window.innerHeight - chip.bottom;
      style.maxHeight = `${Math.max(160, room - 2 * GAP)}px`;
      style.minHeight = `${card.offsetHeight}px`;
    },
  );

  createEffect(
    () => location.pathname + location.search,
    () => ui.close(),
    { defer: true },
  );

  return (
    <>
      <div
        ref={(element) => {
          card = element;
          ui.cardRef(element);
        }}
        popover="manual"
        data-hover-card
        role="group"
        aria-label={detail() ? `About ${hoverName(detail()!)}` : undefined}
        class={[
          // On the ground of a page, where chips keep their own shade in the dark.
          'orb-popup fixed inset-auto m-0 rounded-orb-md border border-orb-line-2 bg-orb-surface text-orb-text shadow-orb-2',
          'w-80 max-w-[calc(100vw-8px)] flex-col gap-orb-3 overflow-y-auto p-orb-4 [&:popover-open]:flex',
        ]}
        // Pressing a button in it with the mouse leaves the focus where it was,
        // so the card still closes when the pointer goes.
        onMouseDown={(event) => {
          if ((event.target as HTMLElement).closest('button')) event.preventDefault();
        }}
      >
        <Show when={detail()}>
          {(it) => (
            <HoverCard
              detail={it()}
              waiting={waiting()}
              href={href()}
              onDone={() => ui.close()}
              onMessage={message()}
            />
          )}
        </Show>
      </div>
      <p role="status" class="sr-only">
        {ui.hover() && ui.byKeyboard() && detail()
          ? `More about ${hoverName(detail()!)}: press the down arrow`
          : ''}
      </p>
    </>
  );
}
