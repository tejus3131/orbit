// What a card comment and a board message share on screen.

/** The rows wear the neutral tokens, never the accent: the accent is for the
 *  main action, and long agent reports have to stay readable. Your own are
 *  one step darker (lighter, at night) and sit on the right. */
export function bubbleClass(mine: boolean): string {
  return `prose-card orb-bubble mt-orb-1 max-w-full rounded-orb-lg px-orb-3 py-orb-2 text-left text-orb-base ${
    mine ? 'bg-orb-sel' : 'bg-orb-bg-2'
  }`;
}

/** The column beside the avatar. A table or a code block may use its whole
 *  width before it has to scroll. While you edit it is always as wide, so the
 *  box does not follow the text. */
export function messageColumnClass(mine: boolean, editing = false): string {
  return `flex min-w-0 max-w-[85%] flex-col has-[pre]:max-w-full has-[table]:max-w-full ${
    mine ? 'items-end text-right' : 'items-start'
  } ${editing ? 'w-full' : ''}`;
}

/** Editing the last message: its Save must not end up under the edge. */
export function showWhole(form: HTMLElement) {
  // With some room under it: exactly at the edge, Save loses half a pixel.
  form.style.scrollMarginBottom = '0.5rem';
  requestAnimationFrame(() => form.scrollIntoView({ block: 'nearest' }));
}

/** Which agent: people name their connections, and one person can run
 *  several. Rows from before connections were recorded just say "Agent". */
export function AgentBadge(props: { connection?: string | null }) {
  return (
    <span
      class="inline-block max-w-40 shrink-0 truncate rounded-orb-xs border border-orb-line-2 px-orb-1 align-bottom text-orb-xs font-medium text-orb-text-2"
      title={
        props.connection
          ? `Sent through the MCP connection “${props.connection}”`
          : 'Sent through an MCP connection'
      }
    >
      Agent
      {props.connection ? ` · ${props.connection}` : ''}
    </span>
  );
}
