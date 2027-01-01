// What the hover card says about a thing. The entity store answers first (a
// rename shows at once), then what this device saved, then one small read
// under the viewer's own permissions, kept for the next time and for offline.
import { createSupabaseRequestClient } from '../server/supabase';
import { MESSAGE_SELECT, messageRow, type MessageRaw } from './boards/comments';
import type { BoardSnapshot } from './boards';
import { cacheDelete, cacheGet, cachePut } from './cache';
import type { CardClaim } from './card-links';
import type { EntityStore } from './entity-store';
import type { HoverKind, HoverTarget } from './hover-card';
import { linkPreview, type LinkPreview } from './link-preview';
import { decodeLabel, LABEL } from './reference-label';
import { requireUser } from './require-user';
import type { PublicStatus } from './status';
import type { Member } from './workspaces';

type Named = { id: string; name: string };
export type HoverPerson = { id: string; name: string; avatarUrl: string | null };
type HoverCardLine = { id: string; number: number | null; title: string; boardId: string };

/** A part left out is not known yet; an empty one is known to be empty. */
export type HoverDetail =
  | {
      kind: 'person';
      person: HoverPerson;
      personId?: string | null;
      workspaceId?: string | null;
      email?: string | null;
      role?: string | null;
      status?: PublicStatus | null;
      teams?: Named[];
    }
  | {
      kind: 'team';
      id: string;
      name: string;
      workspaceId: string | null;
      description?: string;
      members?: HoverPerson[];
      boards?: Named[];
    }
  | {
      kind: 'tag';
      id: string;
      name: string;
      workspaceId: string | null;
      description?: string;
      open?: number;
      latest?: HoverCardLine[];
    }
  | {
      kind: 'card';
      id: string;
      number: number | null;
      title: string;
      boardId: string;
      workspaceId?: string | null;
      boardName?: string;
      listName?: string;
      priority?: string | null;
      statusLine?: string | null;
      finished?: boolean;
      needsYou?: boolean;
      claim?: CardClaim | null;
      people?: (HoverPerson & { group?: boolean })[];
      tags?: Named[];
    }
  | {
      kind: 'board';
      id: string;
      name: string;
      workspaceId: string | null;
      description?: string;
      open?: number;
      lists?: Named[];
    }
  | {
      kind: 'message';
      id: string;
      author: HoverPerson;
      at: string;
      text: string;
      boardId: string | null;
      boardName: string;
      workspaceId: string | null;
      /** The direct message or channel it is in; `boardName` is its name. */
      channelId?: string;
      /** A comment stands on a card. */
      card?: { id: string; title: string };
    }
  | ({ kind: 'link' } & LinkPreview);

type Ask = { kind: HoverKind; id: string; boardId: string | null; workspaceId: string | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOBODY = 'Someone';

type AccountRow = {
  id: string;
  display_name: string | null;
  email?: string | null;
  avatar_url: string | null;
};
const personOf = (row: AccountRow): HoverPerson => ({
  id: row.id,
  name: row.display_name ?? row.email ?? NOBODY,
  avatarUrl: row.avatar_url,
});

const LINK = new RegExp(`!?\\[(${LABEL}*)\\]\\(([^)\\s]*)\\)`, 'g');

/** A message as the words in it: no Markdown signs, names as they are written. */
export function plainWords(body: string): string {
  return body
    .replace(LINK, (_, label: string, to: string) => {
      const sign = to.startsWith('team:') ? '@' : to.startsWith('tag:') ? '#' : '';
      return sign + decodeLabel(label).replace(/^[@#]/, '');
    })
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*\*|__|~~|`{1,3})/g, '')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, 400);
}

type Client = ReturnType<typeof createSupabaseRequestClient>;

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function readPerson(
  db: Client,
  userId: string,
  workspaceId: string | null,
): Promise<HoverDetail | null> {
  const [account, own, member, joined] = await Promise.all([
    db
      .from('accounts')
      .select('id, display_name, email, avatar_url')
      .eq('id', userId)
      .maybeSingle(),
    // A person has a team of their own in every workspace; all wear the same status.
    db
      .from('teams')
      .select('id, workspace_id, status_emoji, status_label, status_clear_at, status_dnd')
      .eq('kind', 'person')
      .eq('account_id', userId)
      .order('status_updated_at', { ascending: false, nullsFirst: false }),
    db.from('workspace_members').select('workspace_id, role').eq('user_id', userId),
    db
      .from('team_members')
      .select('teams!inner(id, name, workspace_id)')
      .eq('user_id', userId)
      .eq('teams.kind', 'group')
      .is('teams.deactivated_at', null),
  ]);
  const row = must(account);
  if (!row) return null;
  const teams = must(own) ?? [];
  const here = teams.find((team) => team.workspace_id === workspaceId) ?? teams[0];
  const place = (here?.workspace_id as string | undefined) ?? null;
  const worn = teams[0];
  const over = worn?.status_clear_at && Date.parse(worn.status_clear_at) <= Date.now();
  return {
    kind: 'person',
    person: personOf(row),
    personId: here?.id ?? null,
    workspaceId: place,
    email: row.email,
    role: must(member)?.find((entry) => entry.workspace_id === place)?.role ?? null,
    status:
      worn && !over
        ? {
            emoji: worn.status_emoji,
            label: worn.status_label,
            clearAt: worn.status_clear_at,
            dnd: worn.status_dnd ?? false,
          }
        : null,
    teams: ((must(joined) ?? []) as unknown as { teams: Named & { workspace_id: string } }[])
      .map((entry) => entry.teams)
      .filter((team) => team.workspace_id === place)
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function readTeam(db: Client, id: string): Promise<HoverDetail | null> {
  const [team, members, grants] = await Promise.all([
    db
      .from('teams')
      .select('id, name, description, workspace_id, kind, account_id')
      .eq('id', id)
      .maybeSingle(),
    db
      .from('team_members')
      .select(
        'account:accounts!team_members_user_id_fkey(id, display_name, email, avatar_url), created_at',
      )
      .eq('team_id', id)
      .order('created_at'),
    db
      .from('board_team_grants')
      .select('boards!inner(id, name)')
      .eq('team_id', id)
      .is('boards.retired_at', null),
  ]);
  const row = must(team);
  if (!row) return null;
  if (row.kind === 'person')
    return row.account_id ? readPerson(db, row.account_id, row.workspace_id) : null;
  return {
    kind: 'team',
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id,
    description: row.description ?? '',
    members: ((must(members) ?? []) as unknown as { account: AccountRow | null }[]).flatMap(
      (entry) => (entry.account ? [personOf(entry.account)] : []),
    ),
    boards: ((must(grants) ?? []) as unknown as { boards: Named }[])
      .map((entry) => entry.boards)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

async function readTag(db: Client, id: string): Promise<HoverDetail | null> {
  const [tag, cards] = await Promise.all([
    db.from('tags').select('id, name, description, workspace_id').eq('id', id).maybeSingle(),
    db
      .from('cards')
      .select('id, number, title, board_id, card_tags!inner(tag_id), boards!inner(retired_at)', {
        count: 'exact',
      })
      .eq('card_tags.tag_id', id)
      .is('resolved_at', null)
      .is('boards.retired_at', null)
      .order('updated_at', { ascending: false })
      .limit(3),
  ]);
  const row = must(tag);
  if (!row) return null;
  const latest = must(cards) ?? [];
  return {
    kind: 'tag',
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id,
    description: row.description ?? '',
    open: cards.count ?? latest.length,
    latest: latest.map((card) => ({
      id: card.id,
      number: card.number,
      title: card.title,
      boardId: card.board_id,
    })),
  };
}

type CardJoin = {
  id: string;
  number: number | null;
  title: string;
  board_id: string;
  priority: string | null;
  status_line: string | null;
  resolved_at: string | null;
  needs_you: boolean | null;
  claim: CardClaim | null;
  lists: { name: string } | null;
  boards: { name: string; workspace_id: string | null } | null;
  card_tags: { tags: Named | null }[];
  card_assignees: { teams: (Named & { kind: string; account: AccountRow | null }) | null }[];
};

async function readCard(db: Client, ask: Ask): Promise<HoverDetail | null> {
  const wanted = db
    .from('cards')
    .select(
      'id, number, title, board_id, priority, status_line, resolved_at, needs_you, claim, lists(name), ' +
        'boards(name, workspace_id), card_tags(tags(id, name)), ' +
        'card_assignees(teams(id, name, kind, account:accounts!teams_account_id_fkey(id, display_name, email, avatar_url)))',
    );
  const one = UUID.test(ask.id)
    ? wanted.eq('id', ask.id)
    : wanted.eq('board_id', ask.boardId!).eq('number', Number(ask.id));
  const row = must(await one.maybeSingle()) as unknown as CardJoin | null;
  if (!row) return null;
  return {
    kind: 'card',
    id: row.id,
    number: row.number,
    title: row.title,
    boardId: row.board_id,
    workspaceId: row.boards?.workspace_id ?? null,
    boardName: row.boards?.name,
    listName: row.lists?.name,
    priority: row.priority,
    statusLine: row.status_line,
    finished: !!row.resolved_at,
    needsYou: !!row.needs_you,
    claim: row.claim,
    people: row.card_assignees.flatMap(({ teams: team }) =>
      !team
        ? []
        : team.account
          ? [personOf(team.account)]
          : [{ id: team.id, name: team.name, avatarUrl: null, group: team.kind === 'group' }],
    ),
    tags: row.card_tags.flatMap(({ tags }) => (tags ? [tags] : [])),
  };
}

async function readBoard(db: Client, id: string): Promise<HoverDetail | null> {
  const [board, lists, open] = await Promise.all([
    db.from('boards').select('id, name, description, workspace_id').eq('id', id).maybeSingle(),
    db.from('lists').select('id, name').eq('board_id', id).order('position'),
    db
      .from('cards')
      .select('id', { count: 'exact', head: true })
      .eq('board_id', id)
      .is('resolved_at', null),
  ]);
  const row = must(board);
  if (!row) return null;
  must(open);
  return {
    kind: 'board',
    id: row.id,
    name: row.name,
    workspaceId: row.workspace_id,
    description: row.description ?? '',
    open: open.count ?? 0,
    lists: must(lists) ?? [],
  };
}

async function readMessage(db: Client, id: string): Promise<HoverDetail | null> {
  const row = must(
    await db
      .from('messages')
      .select(
        `${MESSAGE_SELECT}, card:cards(id, title), board:boards(id, name, workspace_id), channel:channels!messages_channel_id_fkey(id, name, kind, workspace_id)`,
      )
      .eq('id', id)
      .maybeSingle(),
  ) as unknown as
    | (MessageRaw & {
        card: { id: string; title: string } | null;
        board: (Named & { workspace_id: string | null }) | null;
        channel: Named & { kind: string; workspace_id: string };
      })
    | null;
  if (!row || row.deleted_at) return null;
  const said = messageRow(row);
  return {
    kind: 'message',
    id,
    author: { id: said.author_id ?? '', name: said.author, avatarUrl: said.avatar_url ?? null },
    at: said.created_at,
    text: plainWords(said.body),
    ...(row.board
      ? { boardId: row.board.id, boardName: row.board.name, workspaceId: row.board.workspace_id }
      : {
          boardId: null,
          boardName: row.channel.kind === 'dm' ? 'Direct message' : `#${row.channel.name}`,
          workspaceId: row.channel.workspace_id,
          channelId: row.channel.id,
        }),
    ...(row.card ? { card: row.card } : {}),
  };
}

/** Null when there is nothing the viewer may see. */
export async function readHoverDetail(ask: Ask): Promise<HoverDetail | null> {
  'use server';
  const byNumber = ask.kind === 'card' && /^\d+$/.test(ask.id) && UUID.test(ask.boardId ?? '');
  if (!UUID.test(ask.id) && !byNumber) return null;
  const db = createSupabaseRequestClient();
  if (!(await requireUser(db))) return null;
  switch (ask.kind) {
    case 'user':
      return readPerson(db, ask.id, ask.workspaceId);
    case 'team':
      return readTeam(db, ask.id);
    case 'tag':
      return readTag(db, ask.id);
    case 'card':
      return readCard(db, ask);
    case 'board':
      return readBoard(db, ask.id);
    default:
      return readMessage(db, ask.id);
  }
}

const memberPerson = (member: Member | undefined): HoverPerson | null =>
  member ? personOf({ ...member, id: member.user_id }) : null;

/** All of them, or null while one is unknown: half a list would read as the
 *  whole. */
function everyone<T, R>(list: readonly T[], find: (entry: T) => R | null): R[] | null {
  const found = list.map(find);
  return found.every((entry) => entry !== null) ? (found as R[]) : null;
}

/** What the open app already holds. Reactive: it reads the store. */
export function knownDetail(
  entities: EntityStore,
  target: HoverTarget,
  workspaceId: string | null,
): HoverDetail | null {
  const { kind, id } = target;
  if (kind === 'user') {
    const member = entities.memberById(id);
    const person = memberPerson(member);
    if (!member || !person) return null;
    const personId = workspaceId ? entities.personIdOf(workspaceId, id) : null;
    return {
      kind: 'person',
      person,
      email: member.email,
      ...(personId && workspaceId
        ? {
            personId,
            workspaceId,
            teams: entities
              .teamsOfWorkspace(workspaceId)
              .filter((team) => entities.teamMembersOf(team.id).some((link) => link.user_id === id))
              .map((team) => ({ id: team.id, name: team.name })),
          }
        : {}),
    };
  }
  if (kind === 'team') {
    const team = entities.teamById(id);
    const members = everyone(entities.teamMembersOf(id), (link) =>
      memberPerson(entities.memberById(link.user_id)),
    );
    return team
      ? {
          kind: 'team',
          id,
          name: team.name,
          workspaceId: team.workspace_id,
          ...(team.description ? { description: team.description } : {}),
          ...(members?.length ? { members } : {}),
        }
      : null;
  }
  if (kind === 'tag') {
    const tag = entities.tagById(id);
    return tag
      ? {
          kind: 'tag',
          id,
          name: tag.name,
          workspaceId: tag.workspace_id,
          ...(tag.description ? { description: tag.description } : {}),
        }
      : null;
  }
  if (kind === 'board') {
    const board = entities.boardById(id);
    return board
      ? {
          kind: 'board',
          id,
          name: board.name,
          workspaceId: board.workspace_id,
          description: board.description ?? '',
        }
      : null;
  }
  if (kind === 'card') {
    const card = entities.cardById(id);
    if (!card) return null;
    const board = entities.boardById(card.board_id);
    const people = everyone(card.assignees, (personId) => {
      const team = entities.teamById(personId);
      return (
        memberPerson(entities.memberByPersonId(personId)) ??
        (team ? { id: team.id, name: team.name, avatarUrl: null, group: true } : null)
      );
    });
    return {
      kind: 'card',
      id,
      number: card.number,
      title: card.title,
      boardId: card.board_id,
      priority: card.priority,
      statusLine: card.status_line,
      finished: !!card.resolved_at,
      needsYou: !!card.needs_you,
      claim: card.claim,
      tags: entities.tagsOfCard(id).map(({ id: tagId, name }) => ({ id: tagId, name })),
      ...(people ? { people } : {}),
      ...(board ? { boardName: board.name, workspaceId: board.workspace_id } : {}),
    };
  }
  return null;
}

const askOf = (target: HoverTarget, workspaceId: string | null): Ask => ({
  kind: target.kind,
  id: target.id,
  boardId: target.boardId ?? null,
  // Only a person says something else in another workspace.
  workspaceId: target.kind === 'user' ? workspaceId : null,
});
const keyOf = (ask: Ask) => `hover:${ask.kind}:${ask.id}:${ask.boardId ?? ask.workspaceId ?? ''}`;

/** A board or card of a board this device saved, so a first look offline also
 *  finds something. */
async function fromSavedBoard(ask: Ask): Promise<HoverDetail | null> {
  const boardId = ask.kind === 'board' ? ask.id : ask.boardId;
  if (!boardId || (ask.kind !== 'board' && ask.kind !== 'card')) return null;
  const saved = await cacheGet<BoardSnapshot>(`board:${boardId}`);
  if (!saved || saved.denied) return null;
  const { board, lists, cards } = saved;
  if (ask.kind === 'board')
    return {
      kind: 'board',
      id: board.id,
      name: board.name,
      workspaceId: board.workspace_id,
      description: board.description ?? '',
      open: cards.filter((card) => !card.resolved_at).length,
      lists: lists.map(({ id, name }) => ({ id, name })),
    };
  const card = cards.find((entry) => entry.number === Number(ask.id));
  if (!card) return null;
  return {
    kind: 'card',
    id: card.id,
    number: card.number,
    title: card.title,
    boardId: board.id,
    workspaceId: board.workspace_id,
    boardName: board.name,
    listName: lists.find((list) => list.id === card.list_id)?.name,
    priority: card.priority,
    statusLine: card.status_line,
    finished: !!card.resolved_at,
    needsYou: !!card.needs_you,
    claim: card.claim,
    tags: card.tags.map(({ id, name }) => ({ id, name })),
  };
}

/** Read again only after this long: a second look costs nothing. */
const FRESH_MS = 30_000;

export type HoverAnswer = {
  /** From this device; null when nothing was saved. */
  saved: Promise<HoverDetail | null>;
  /** From the server; rejects when it did not answer. */
  fresh: Promise<HoverDetail | null>;
};

/** One per signed-in visit, so what one person read never reaches the next. */
export function createHoverReader() {
  const recent = new Map<string, { at: number; answer: Promise<HoverDetail | null> }>();
  return (target: HoverTarget, workspaceId: string | null): HoverAnswer => {
    if (target.kind === 'link')
      return {
        saved: Promise.resolve(null),
        fresh: linkPreview(target.id).then((found) => found && { kind: 'link', ...found }),
      };
    const ask = askOf(target, workspaceId);
    const key = keyOf(ask);
    const saved = cacheGet<HoverDetail>(key).then((held) => held ?? fromSavedBoard(ask));
    const last = recent.get(key);
    if (last && Date.now() - last.at < FRESH_MS) return { saved, fresh: last.answer };
    const answer = readHoverDetail(ask).then((detail) => {
      // No longer there, or no longer theirs to see: the saved one goes too.
      if (detail) cachePut(key, detail);
      else cacheDelete(key);
      return detail;
    });
    recent.set(key, { at: Date.now(), answer });
    answer.catch(() => recent.delete(key));
    return { saved, fresh: answer };
  };
}
