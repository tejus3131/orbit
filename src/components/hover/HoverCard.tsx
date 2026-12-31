// What the card over a name says, the same way for everything: a head, one or
// two facts, what belongs to it, and where to go.
import type { JSX } from '@solidjs/web';
import { For, Match, Show, Switch, createSignal } from 'solid-js';

import type { HoverDetail, HoverPerson } from '../../lib/hover-detail';
import { shortAge } from '../../lib/inbox-groups';
import { boardPath, personPath, tagPath, teamPath } from '../../lib/nav/addresses';
import { copyShareLink } from '../../lib/nav/share-link';
import { showToast } from '../../lib/toasts';
import { ClaimMark, NeedsYouMark, useLiveClaim } from '../board/CardMarks';
import { PriorityPill } from '../PriorityPill';
import { tagHue } from '../TagChip';
import { momentLabel } from '../status/clear-after';
import { Avatar } from '../ui/Avatar';
import { Button, buttonClass } from '../ui/Button';
import { EntityChip } from '../ui/EntityChip';
import { Skeleton } from '../ui/Feedback';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-paths';
import { copyText } from '../ui/pointer-menu';
import { FOCUS } from '../ui/styles';

type Of<K extends HoverDetail['kind']> = Extract<HoverDetail, { kind: K }>;

/** Where the thing lives. */
export function hoverAddress(detail: HoverDetail): string {
  switch (detail.kind) {
    case 'person':
      return detail.personId
        ? personPath(detail.personId, detail.workspaceId)
        : `/u/${detail.person.id}`;
    case 'team':
      return teamPath(detail.id, detail.workspaceId);
    case 'tag':
      return detail.workspaceId ? tagPath(detail.workspaceId, detail.id) : '/search';
    case 'card':
      return `${boardPath(detail.boardId, detail.workspaceId)}?card=${detail.id}`;
    case 'board':
      return boardPath(detail.id, detail.workspaceId);
    case 'message': {
      const board = boardPath(detail.boardId, detail.workspaceId);
      return detail.card
        ? `${board}?card=${detail.card.id}&comment=${detail.id}`
        : `${board}?chat=${detail.id}`;
    }
    case 'link':
      return detail.url;
  }
}

export function hoverName(detail: HoverDetail): string {
  switch (detail.kind) {
    case 'person':
      return detail.person.name;
    case 'team':
      return `@${detail.name}`;
    case 'tag':
      return `#${detail.name}`;
    case 'card':
      return detail.title;
    case 'board':
      return detail.name;
    case 'message':
      return `Message from ${detail.author.name}`;
    case 'link':
      return detail.title;
  }
}

const OPEN: Record<HoverDetail['kind'], string> = {
  person: 'Open profile',
  team: 'Open team',
  tag: 'Open tag',
  card: 'Open card',
  board: 'Open board',
  message: 'Open message',
  link: 'Open in a new tab',
};

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

export function HoverCard(props: {
  detail: HoverDetail;
  /** More is on its way. */
  waiting: boolean;
  /** Where "Open" goes: a card may open beside the page you are on. */
  href: string;
  onDone: () => void;
}) {
  /** A plain click leaves this page; a new tab leaves the card where it is. */
  const go = (event: MouseEvent) => {
    if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) props.onDone();
  };
  const as = <K extends HoverDetail['kind']>(kind: K) =>
    (props.detail.kind === kind ? props.detail : false) as Of<K> | false;
  return (
    <>
      <Switch>
        <Match when={as('person')}>
          {(it) => <PersonBody it={it()} href={props.href} go={go} />}
        </Match>
        <Match when={as('team')}>{(it) => <TeamBody it={it()} href={props.href} go={go} />}</Match>
        <Match when={as('tag')}>{(it) => <TagBody it={it()} href={props.href} go={go} />}</Match>
        <Match when={as('card')}>{(it) => <CardBody it={it()} href={props.href} go={go} />}</Match>
        <Match when={as('board')}>
          {(it) => <BoardBody it={it()} href={props.href} go={go} />}
        </Match>
        <Match when={as('message')}>
          {(it) => <MessageBody it={it()} href={props.href} go={go} />}
        </Match>
        <Match when={as('link')}>{(it) => <LinkBody it={it()} />}</Match>
      </Switch>
      <Show when={props.waiting}>
        <Skeleton class="h-10 w-full" />
      </Show>
      <div class="mt-auto flex items-center gap-orb-1 pt-orb-1">
        <a
          href={props.href}
          target={props.detail.kind === 'link' ? '_blank' : undefined}
          rel={props.detail.kind === 'link' ? 'noopener noreferrer' : undefined}
          onClick={go}
          class={buttonClass('secondary', 'sm')}
        >
          {OPEN[props.detail.kind]}
        </a>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            if (props.detail.kind === 'link')
              return void copyText(props.detail.url, 'Link copied.');
            const [path = '', query] = hoverAddress(props.detail).split('?');
            void copyShareLink(path, query ? `?${query}` : '');
          }}
        >
          <Icon name="link" />
          Copy link
        </Button>
      </div>
    </>
  );
}

type Body<K extends HoverDetail['kind']> = {
  it: Of<K>;
  href: string;
  go: (event: MouseEvent) => void;
};

function Head(props: {
  picture?: JSX.Element;
  title: string;
  /** The words stand beside the middle of a large picture. */
  middle?: boolean;
  href: string;
  go: (event: MouseEvent) => void;
  children?: JSX.Element;
}) {
  return (
    <div class={['flex gap-orb-3', props.middle ? 'items-center' : 'items-start']}>
      {props.picture}
      <div class="min-w-0 flex-1">
        <a
          href={props.href}
          onClick={props.go}
          class={[
            'line-clamp-3 rounded-orb-xs text-orb-base font-semibold break-words text-orb-text hover:underline',
            FOCUS,
          ]}
        >
          {props.title}
        </a>
        <div class="text-orb-sm text-orb-text-2">{props.children}</div>
      </div>
    </div>
  );
}

const Tile = (props: { icon: IconName }) => (
  <span class="flex size-8 shrink-0 items-center justify-center rounded-orb-sm bg-orb-bg-2 text-orb-text-2">
    <Icon name={props.icon} />
  </span>
);

const Text = (props: { text: string | undefined }) => (
  <Show when={props.text?.trim()}>
    <p class="line-clamp-3 break-words text-orb-md text-orb-text-2">{props.text}</p>
  </Show>
);

const FACES = 6;
function Faces(props: { people: (HoverPerson & { group?: boolean })[] }) {
  return (
    <Show when={props.people.length > 0}>
      <span class="flex items-center -space-x-1">
        <For each={props.people.slice(0, FACES)}>
          {(person) => (
            <span class="flex rounded-orb-full ring-2 ring-orb-surface">
              <Avatar name={person.name} src={person.avatarUrl ?? undefined} />
            </span>
          )}
        </For>
        <Show when={props.people.length > FACES}>
          <span class="pl-orb-2 text-orb-sm text-orb-text-3">+{props.people.length - FACES}</span>
        </Show>
      </span>
    </Show>
  );
}

const CHIPS = 4;
/** A row of what belongs to it; the rest as a number. */
function Chips(props: { count: number; children: JSX.Element }) {
  return (
    <Show when={props.count > 0}>
      <div class="flex flex-wrap items-center gap-orb-1">
        {props.children}
        <Show when={props.count > CHIPS}>
          <span class="text-orb-sm text-orb-text-3">+{props.count - CHIPS}</span>
        </Show>
      </div>
    </Show>
  );
}

const ROLE: Record<string, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

function PersonBody(props: Body<'person'>) {
  const status = () => {
    const worn = props.it.status;
    return worn && (worn.emoji || worn.label || worn.dnd) ? worn : null;
  };
  const copyEmail = async (email: string) => {
    try {
      await navigator.clipboard.writeText(email);
      showToast({ message: 'Email copied.' });
    } catch {
      showToast({ message: email, tone: 'plain' });
    }
  };
  return (
    <>
      <Head
        picture={
          <Avatar
            name={props.it.person.name}
            src={props.it.person.avatarUrl ?? undefined}
            size={64}
          />
        }
        title={props.it.person.name}
        middle
        href={props.href}
        go={props.go}
      >
        <Show when={props.it.role}>{(role) => <p>{ROLE[role()] ?? role()}</p>}</Show>
        <Show when={status()}>
          {(worn) => (
            <>
              <Show when={worn().emoji || worn().label}>
                <p class="break-words text-orb-text">
                  {[worn().emoji, worn().label].filter(Boolean).join(' ')}
                </p>
              </Show>
              <Show when={worn().dnd}>
                <p class="flex items-center gap-orb-1 text-orb-text">
                  <Icon name="moon" /> Do not disturb
                </p>
              </Show>
              <Show when={worn().clearAt}>
                {(until) => <p class="text-orb-text-3">Until {momentLabel(until())}</p>}
              </Show>
            </>
          )}
        </Show>
      </Head>
      <Show when={props.it.email}>
        {(email) => (
          <div class="flex items-center gap-orb-1 text-orb-md text-orb-text-2">
            <span class="min-w-0 truncate">{email()}</span>
            <Button variant="ghost" size="sm" onClick={() => void copyEmail(email())}>
              Copy email
            </Button>
          </div>
        )}
      </Show>
      <Chips count={props.it.teams?.length ?? 0}>
        <For each={props.it.teams?.slice(0, CHIPS)}>
          {(team) => (
            <EntityChip
              entity={{ kind: 'team', label: team.name }}
              href={teamPath(team.id, props.it.workspaceId)}
            />
          )}
        </For>
      </Chips>
    </>
  );
}

function TeamBody(props: Body<'team'>) {
  const facts = () =>
    [
      props.it.members && many(props.it.members.length, 'member'),
      props.it.boards && many(props.it.boards.length, 'board'),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      <Head
        picture={<Tile icon="users" />}
        title={`@${props.it.name}`}
        href={props.href}
        go={props.go}
      >
        {facts()}
      </Head>
      <Text text={props.it.description} />
      <Faces people={props.it.members ?? []} />
      <Chips count={props.it.boards?.length ?? 0}>
        <For each={props.it.boards?.slice(0, CHIPS)}>
          {(board) => (
            <EntityChip
              entity={{ kind: 'board', label: board.name }}
              href={boardPath(board.id, props.it.workspaceId)}
            />
          )}
        </For>
      </Chips>
    </>
  );
}

function TagBody(props: Body<'tag'>) {
  return (
    <>
      <Head
        picture={
          <span class="flex size-8 shrink-0 items-center justify-center rounded-orb-sm bg-orb-bg-2">
            <span
              class="size-3 rounded-orb-full"
              style={{ 'background-color': `var(--orb-tag-${tagHue(props.it.id)})` }}
            />
          </span>
        }
        title={`#${props.it.name}`}
        href={props.href}
        go={props.go}
      >
        <Show when={props.it.open !== undefined}>{many(props.it.open!, 'open card')}</Show>
      </Head>
      <Text text={props.it.description} />
      <Show when={props.it.latest?.length}>
        <ul class="-mx-orb-2">
          <For each={props.it.latest}>
            {(card) => (
              <li>
                <a
                  href={`${boardPath(card.boardId, props.it.workspaceId)}?card=${card.id}`}
                  onClick={props.go}
                  class={[
                    'flex min-h-(--orb-control-sm) items-center gap-orb-2 rounded-orb-sm px-orb-2 text-orb-md text-orb-text hover:bg-orb-bg-2',
                    FOCUS,
                  ]}
                >
                  <span class="shrink-0 text-orb-sm text-orb-text-3 tabular-nums">
                    #{card.number}
                  </span>
                  <span class="truncate">{card.title}</span>
                </a>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </>
  );
}

function CardBody(props: Body<'card'>) {
  const claim = useLiveClaim(() => props.it.claim);
  const facts = () =>
    [
      props.it.number && `#${props.it.number}`,
      props.it.boardName,
      props.it.finished ? 'Finished' : props.it.listName,
    ]
      .filter(Boolean)
      .join(' · ');
  const marks = () =>
    !!props.it.priority || !!props.it.needsYou || !!claim() || !!props.it.tags?.length;
  return (
    <>
      <Head title={props.it.title} href={props.href} go={props.go}>
        {facts()}
      </Head>
      <Text text={props.it.statusLine ?? undefined} />
      <Show when={marks()}>
        <div class="flex flex-wrap items-center gap-orb-2 text-orb-sm">
          <Show when={props.it.needsYou}>
            <NeedsYouMark />
          </Show>
          <Show when={claim()}>{(held) => <ClaimMark claim={held()} />}</Show>
          <Show when={props.it.priority}>
            {(priority) => <PriorityPill priority={priority()} />}
          </Show>
          <For each={props.it.tags?.slice(0, CHIPS)}>
            {(tag) => (
              <EntityChip entity={{ kind: 'tag', label: `#${tag.name}`, hue: tagHue(tag.id) }} />
            )}
          </For>
        </div>
      </Show>
      <Faces people={props.it.people ?? []} />
    </>
  );
}

function BoardBody(props: Body<'board'>) {
  const facts = () =>
    [
      props.it.open !== undefined && many(props.it.open, 'open card'),
      props.it.lists && many(props.it.lists.length, 'list'),
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <>
      <Head picture={<Tile icon="kanban" />} title={props.it.name} href={props.href} go={props.go}>
        {facts()}
      </Head>
      <Text text={props.it.description} />
      <Chips count={props.it.lists?.length ?? 0}>
        <For each={props.it.lists?.slice(0, CHIPS)}>
          {(list) => <EntityChip entity={{ kind: 'list', label: list.name }} />}
        </For>
      </Chips>
    </>
  );
}

function LinkBody(props: { it: Of<'link'> }) {
  const [broken, setBroken] = createSignal(false);
  return (
    <>
      <Show when={!broken() && props.it.image}>
        {(image) => (
          <img
            src={image()}
            alt=""
            referrerpolicy="no-referrer"
            class="aspect-[1.91] w-full rounded-orb-sm border border-orb-line object-cover"
            onError={() => setBroken(true)}
          />
        )}
      </Show>
      <div class="min-w-0">
        <p class="truncate text-orb-xs text-orb-text-3">{props.it.site}</p>
        <p class="line-clamp-2 text-orb-base font-semibold break-words">{props.it.title}</p>
        <p class="line-clamp-3 text-orb-sm break-words text-orb-text-2">{props.it.description}</p>
      </div>
    </>
  );
}

function MessageBody(props: Body<'message'>) {
  return (
    <>
      <Head
        picture={
          <Avatar
            name={props.it.author.name}
            src={props.it.author.avatarUrl ?? undefined}
            size={32}
          />
        }
        title={props.it.author.name}
        href={props.href}
        go={props.go}
      >
        {props.it.card ? props.it.card.title : props.it.boardName} · {shortAge(props.it.at)}
      </Head>
      <p class="line-clamp-5 text-orb-md break-words whitespace-pre-line text-orb-text">
        {props.it.text}
      </p>
    </>
  );
}
