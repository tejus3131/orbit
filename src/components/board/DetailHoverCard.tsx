// The card over a name, tag or card reference: what it points at, and one
// click to go there.
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';

import { Avatar } from '../Avatar';
import { AssigneeAvatar } from './AssigneeAvatar';
import { TagChip } from '../TagChip';
import { statusOf, type PublicStatus } from '../../lib/status';
import { useEntities } from '../../lib/entity-store';
import { type CardView, type CrossCard, type ListRow } from '../../lib/boards';
import { boardPath, tagPath, teamPath } from '../../lib/nav/addresses';
import type { HoverTarget } from '../../lib/hover-card';
import { type Member, type TeamView } from '../../lib/workspaces';
import { Icon } from '../ui/Icon';
import { FOCUS } from '../ui/styles';

export function DetailHoverCard(props: {
  hover: HoverTarget | null;
  cardRef: (element: HTMLElement) => void;
  boardId: string;
  workspaceId: string | null;
  members: Member[];
  cards: CardView[];
  lists: ListRow[];
  crossCards: CrossCard[];
  workspaceTags: { id: string; name: string }[];
  teams: TeamView[];
  /** A card of this board opens beside it. */
  onOpenCard: (cardId: string, clientOp: string | null) => void;
  onClose: () => void;
}) {
  const entities = useEntities();
  // Below the name; when space runs short, its bottom sits above the name, so
  // no height is guessed.
  const position = () => {
    const { rect } = props.hover!;
    const left = `${Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 296))}px`;
    return rect.bottom + 240 <= window.innerHeight
      ? { left, top: `${rect.bottom + 6}px` }
      : { left, bottom: `${Math.max(8, window.innerHeight - rect.top + 6)}px` };
  };

  const [status, setStatus] = createSignal<PublicStatus | null>(null);
  createEffect(
    () => (props.hover?.kind === 'user' ? props.hover.id : null),
    (userId) => {
      setStatus(null);
      if (userId)
        void statusOf(userId)
          .then(setStatus)
          .catch(() => {});
    },
  );
  const find = <T extends { id: string }>(kind: HoverTarget['kind'], list: T[]) =>
    props.hover?.kind === kind ? list.find((entry) => entry.id === props.hover!.id) : undefined;
  const person = () =>
    props.hover?.kind === 'user'
      ? props.members.find((member) => member.user_id === props.hover!.id)
      : undefined;
  const team = () => find('team', props.teams);
  // The store first, so a rename shows here at once.
  const tag = () =>
    props.hover?.kind === 'tag'
      ? (entities.tagById(props.hover.id) ?? find('tag', props.workspaceTags))
      : undefined;
  const card = () =>
    props.hover?.kind === 'card'
      ? props.cards.find((c) => c.id === props.hover!.id || c.number === Number(props.hover!.id))
      : undefined;
  const crossCard = () => (card() ? undefined : find('card', props.crossCards));

  const href = createMemo((): string | null => {
    if (person()) return `/u/${person()!.user_id}`;
    if (team()) return teamPath(team()!.id, props.workspaceId);
    if (tag() && props.workspaceId) return tagPath(props.workspaceId, tag()!.id);
    if (card()) return `${boardPath(props.boardId, props.workspaceId)}?card=${card()!.id}`;
    if (crossCard()) return `${boardPath(crossCard()!.board_id)}?card=${crossCard()!.id}`;
    return null;
  });
  const go = (event: MouseEvent) => {
    // A new tab or window leaves this page as it is.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const here = card();
    if (here) {
      event.preventDefault();
      props.onOpenCard(here.id, here.client_op ?? null);
    }
    props.onClose();
  };

  return (
    <Show when={props.hover && href()}>
      {(to) => (
        <a
          ref={(element) => props.cardRef(element)}
          href={to()}
          onClick={go}
          data-hover-card
          class={`fixed z-[60] flex w-72 flex-col gap-orb-2 rounded-orb-lg border border-orb-line-2 bg-orb-surface p-orb-3 text-left text-orb-sm text-orb-text-2 no-underline shadow-2xl hover:border-orb-text-3 ${FOCUS}`}
          style={position()}
        >
          <Show when={person()}>
            {(member) => (
              <Head
                picture={
                  <Avatar
                    src={member().avatar_url}
                    name={member().display_name}
                    email={member().email}
                    size="md"
                  />
                }
                title={member().display_name ?? member().email ?? 'Someone'}
              >
                <Show when={status()?.label || status()?.emoji || status()?.dnd}>
                  <span class="block truncate text-orb-text">
                    {[status()!.emoji, status()!.label].filter(Boolean).join(' ')}
                    {status()!.dnd ? ' · do not disturb' : ''}
                  </span>
                </Show>
                <span class="block truncate">{member().email}</span>
                <span class="block text-orb-text-3">{member().role} of this workspace</span>
              </Head>
            )}
          </Show>
          <Show when={team()}>
            {(group) => (
              <>
                <Head picture={<Icon name="users" size={20} />} title={group().name}>
                  <span class="block text-orb-text-3">Team of {group().members.length}</span>
                </Head>
                <Show when={group().description}>
                  <span class="line-clamp-3">{group().description}</span>
                </Show>
                <span class="flex -space-x-1.5">
                  <For each={group().members.slice(0, 6)}>
                    {(entry) => {
                      const member = () => props.members.find((m) => m.user_id === entry.user_id);
                      return (
                        <span class="rounded-orb-full ring-2 ring-orb-surface">
                          <Avatar
                            src={member()?.avatar_url}
                            name={member()?.display_name}
                            email={member()?.email}
                            size="xs"
                          />
                        </span>
                      );
                    }}
                  </For>
                </span>
              </>
            )}
          </Show>
          <Show when={tag()}>
            {(label) => <Head picture={<Icon name="tag" size={20} />} title={`#${label().name}`} />}
          </Show>
          <Show when={card()}>
            {(target) => (
              <>
                <CardTitle number={target().number} title={target().title} />
                <span class="text-orb-text-3">
                  {props.lists.find((list) => list.id === target().list_id)?.name}
                  <Show when={target().priority}>
                    {' · '}
                    <span class="capitalize">{target().priority}</span>
                  </Show>
                </span>
                <Show when={target().status_line}>
                  <span class="line-clamp-2">{target().status_line}</span>
                </Show>
                <Show when={target().assignees.length + target().tags.length > 0}>
                  <span class="flex flex-wrap items-center gap-orb-1">
                    <For each={target().assignees}>
                      {(teamId) => <AssigneeAvatar teamId={teamId} members={props.members} />}
                    </For>
                    <For each={target().tags}>
                      {(entry) => <TagChip tagId={entry.id} fallbackName={entry.name} />}
                    </For>
                  </span>
                </Show>
              </>
            )}
          </Show>
          <Show when={crossCard()}>
            {(target) => (
              <>
                <CardTitle number={target().number} title={target().title} />
                <span class="text-orb-text-3">On {target().board_name}</span>
              </>
            )}
          </Show>
          <span class="flex items-center gap-orb-1 text-orb-xs font-medium text-orb-accent-text">
            {OPENS[props.hover!.kind]}
            <Icon name="caret-right" />
          </span>
        </a>
      )}
    </Show>
  );
}

const OPENS: Record<HoverTarget['kind'], string> = {
  user: 'Open profile',
  team: 'Open team',
  tag: 'See its cards',
  card: 'Open card',
};

function Head(props: { picture: JSX.Element; title: string; children?: JSX.Element }) {
  return (
    <span class="flex items-center gap-orb-3">
      <span class="shrink-0 text-orb-text-3">{props.picture}</span>
      <span class="min-w-0 flex-1">
        <span class="block truncate text-orb-base font-semibold text-orb-text">{props.title}</span>
        {props.children}
      </span>
    </span>
  );
}

function CardTitle(props: { number: number | null; title: string | null }) {
  return (
    <span class="line-clamp-3 break-words text-orb-base font-semibold text-orb-text">
      <span class="font-normal text-orb-text-3">#{props.number}</span> {props.title}
    </span>
  );
}
