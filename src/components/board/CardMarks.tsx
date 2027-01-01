// What stands on a card besides its own words: who is working on it and what
// it links to. Shared by the card on the board and the open card.
import { createEffect, createSignal, type ParentProps } from 'solid-js';

import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';
import { linkLabel, liveClaim, type CardClaim, type CardLink } from '../../lib/card-links';

/** The claim while it holds, and null the moment it runs out: a crashed run
 *  leaves the board without anyone pressing anything. */
export function useLiveClaim(claim: () => CardClaim | null | undefined) {
  const [now, setNow] = createSignal(Date.now());
  createEffect(
    () => claim()?.expires_at,
    (until) => {
      setNow(Date.now());
      const left = until ? Date.parse(until) - Date.now() : 0;
      if (left <= 0) return;
      const timer = setTimeout(() => setNow(Date.now()), left);
      return () => clearTimeout(timer);
    },
  );
  return () => liveClaim(claim(), now());
}

const until = (claim: CardClaim) =>
  new Date(claim.expires_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** "run 7", with a robot: an agent is on this card. */
export function ClaimMark(props: { claim: CardClaim }) {
  const name = () => props.claim.label ?? 'an agent';
  return (
    <span
      data-claim
      class="inline-flex min-w-0 max-w-48 items-center gap-orb-1 rounded-orb-xs bg-orb-sel px-1.5 py-0.5 font-medium text-orb-text"
      title={`${name()} is working on this until ${until(props.claim)}${
        props.claim.connection_name && props.claim.connection_name !== name()
          ? ` · ${props.claim.connection_name}`
          : ''
      }`}
    >
      <Icon name="robot" label="Being worked on by" />
      <span class="truncate">{name()}</span>
    </span>
  );
}

/** An agent waits for a person here. */
export function NeedsYouMark() {
  return (
    <span
      data-needs-you
      class="inline-flex shrink-0 items-center gap-orb-1 rounded-orb-xs bg-orb-warning-tint px-1.5 py-0.5 text-orb-xs font-medium text-orb-text"
    >
      <Icon name="warning-circle" />
      Needs you
    </span>
  );
}

/** One link. Opening it never opens or drags the card under it. */
export function LinkChip(props: ParentProps & { link: CardLink }) {
  return (
    <span class="inline-flex min-w-0 max-w-64 items-center gap-orb-1 rounded-orb-xs bg-orb-bg-2 align-middle px-1.5 py-0.5 font-medium text-orb-text">
      <a
        href={props.link.url}
        target="_blank"
        rel="noopener noreferrer"
        draggable="false"
        title={props.link.url}
        class={`inline-flex min-w-0 items-center gap-orb-1 rounded-orb-xs hover:underline ${FOCUS}`}
        data-web-link
        onClick={(event) => event.stopPropagation()}
      >
        <Icon name="link" />
        <span class="truncate">{linkLabel(props.link)}</span>
      </a>
      {props.children}
    </span>
  );
}
