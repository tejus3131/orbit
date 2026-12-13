-- 0141: workspace content and history point at person teams (card #340,
-- ADR-0031; stage 1 slice 2 of the redesign).
--
-- Who created, resolved, deleted, retired, invited, acted or is assigned
-- is now the person's team in that workspace, not their account, so the
-- record keeps a name after they leave. Card assignment also takes group
-- teams. Saved `user:` mentions are rewritten once to name the person
-- team; `@` always names a team from here on.
--
-- Comments and chat keep their account author until the channel tables
-- replace them; board grants and the board creator change with the one
-- access table.
--
-- expand-contract: columns are renamed and repointed in one step, after
-- their rows are converted; breaking steps are fine before the release.

-- ---------------------------------------------------------------------
-- Lookups. Invoker rights: row security answers only for workspaces the
-- caller belongs to.
-- ---------------------------------------------------------------------

create function public.person_of(p_workspace_id uuid, p_account_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
  select t.id from public.teams t
  where t.workspace_id = p_workspace_id and t.account_id = p_account_id
    and t.kind = 'person'
$$;

create function public.account_of(p_team_id uuid)
returns uuid
language sql
stable
set search_path = public
as $$
  select t.account_id from public.teams t
  where t.id = p_team_id and t.kind = 'person'
$$;

-- Person and everyone teams are now readable: they name the people in the
-- record. Every list of teams filters on kind = 'group'.
drop policy teams_select_members on public.teams;
create policy teams_select_members on public.teams
  for select using (public.user_workspace_role(workspace_id) is not null);

-- ---------------------------------------------------------------------
-- Data move. Triggers are off while rows are rewritten: this is not a
-- change anyone made, so no revision, event, broadcast or guard applies.
-- ---------------------------------------------------------------------

alter table public.cards disable trigger user;
alter table public.lists disable trigger user;
alter table public.boards disable trigger user;
alter table public.events disable trigger user;
alter table public.card_assignees disable trigger user;
alter table public.card_comments disable trigger user;
alter table public.board_messages disable trigger user;
alter table public.notifications disable trigger user;
alter table public.workspace_invites disable trigger user;
alter table public.tags disable trigger user;
alter table public.teams disable trigger user;

-- Everyone the record names needs a person team, including people who
-- left before person teams existed. They get no seat.
create temporary table slice2_refs on commit drop as
  select b.workspace_id, c.created_by as account_id
    from public.cards c join public.boards b on b.id = c.board_id
  union
  select b.workspace_id, c.resolved_by
    from public.cards c join public.boards b on b.id = c.board_id
  union
  select b.workspace_id, a.user_id
    from public.card_assignees a
    join public.cards c on c.id = a.card_id
    join public.boards b on b.id = c.board_id
  union
  select b.workspace_id, l.deleted_by
    from public.lists l join public.boards b on b.id = l.board_id
  union
  select b.workspace_id, b.retired_by from public.boards b
  union
  select i.workspace_id, i.invited_by from public.workspace_invites i
  union
  select b.workspace_id, e.actor_id
    from public.events e join public.boards b on b.id = e.board_id
  union
  select b.workspace_id, (item->>'id')::uuid
    from public.events e
    join public.boards b on b.id = e.board_id
    cross join lateral jsonb_array_elements(
      coalesce(e.detail->'added', '[]'::jsonb)
      || coalesce(e.detail->'removed', '[]'::jsonb)) as item
   where e.kind = 'assignees' and jsonb_typeof(item) = 'object' and item ? 'id'
  union
  select src.workspace_id, (m[1])::uuid
    from (
      select b.workspace_id, c.description as body
        from public.cards c join public.boards b on b.id = c.board_id
      union all
      select b.workspace_id, cm.body
        from public.card_comments cm
        join public.cards c on c.id = cm.card_id
        join public.boards b on b.id = c.board_id
      union all
      select b.workspace_id, bm.body
        from public.board_messages bm join public.boards b on b.id = bm.board_id
      union all
      select b.workspace_id, e.detail::text
        from public.events e join public.boards b on b.id = e.board_id
      union all
      select b.workspace_id, n.body
        from public.notifications n join public.boards b on b.id = n.board_id
      union all
      select b.workspace_id, b.description from public.boards b
      union all
      select t.workspace_id, t.description from public.tags t
      union all
      select t.workspace_id, t.description from public.teams t
    ) src
    cross join lateral regexp_matches(
      coalesce(src.body, ''),
      '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m;

insert into public.teams (workspace_id, kind, account_id, name, photo)
select r.workspace_id, 'person', p.id,
       left(coalesce(nullif(btrim(p.display_name), ''),
                     nullif(split_part(p.email, '@', 1), ''),
                     'Member'), 60),
       p.avatar_url
from slice2_refs r
join public.profiles p on p.id = r.account_id
where r.workspace_id is not null
on conflict (workspace_id, account_id)
  where kind = 'person' and account_id is not null
do nothing;

alter table public.cards
  drop constraint cards_created_by_fkey,
  drop constraint cards_resolved_by_fkey;
alter table public.lists drop constraint lists_deleted_by_fkey;
alter table public.boards drop constraint boards_retired_by_fkey;
alter table public.events drop constraint events_actor_id_fkey;
alter table public.card_assignees drop constraint card_assignees_user_id_fkey;
alter table public.workspace_invites drop constraint workspace_invites_invited_by_fkey;
alter table public.card_assignees rename column user_id to team_id;
alter index public.card_assignees_user_idx rename to card_assignees_team_idx;

update public.cards c
   set created_by = public.person_of(b.workspace_id, c.created_by),
       resolved_by = public.person_of(b.workspace_id, c.resolved_by)
  from public.boards b
 where b.id = c.board_id and (c.created_by is not null or c.resolved_by is not null);
update public.lists l
   set deleted_by = public.person_of(b.workspace_id, l.deleted_by)
  from public.boards b
 where b.id = l.board_id and l.deleted_by is not null;
update public.boards
   set retired_by = public.person_of(workspace_id, retired_by)
 where retired_by is not null;
update public.workspace_invites
   set invited_by = public.person_of(workspace_id, invited_by)
 where invited_by is not null;
update public.events e
   set actor_id = public.person_of(b.workspace_id, e.actor_id)
  from public.boards b
 where b.id = e.board_id and e.actor_id is not null;
delete from public.card_assignees a
 where not exists (
   select 1 from public.cards c join public.boards b on b.id = c.board_id
   where c.id = a.card_id and public.person_of(b.workspace_id, a.team_id) is not null);
update public.card_assignees a
   set team_id = public.person_of(b.workspace_id, a.team_id)
  from public.cards c join public.boards b on b.id = c.board_id
 where c.id = a.card_id;

-- The timeline's assignee chips carry ids too.
update public.events e
   set detail = e.detail || (
     select jsonb_object_agg(side.key, (
       select coalesce(jsonb_agg(
                case
                  when jsonb_typeof(item) = 'object'
                       and public.person_of(b.workspace_id, (item->>'id')::uuid) is not null
                  then item || jsonb_build_object(
                         'id', public.person_of(b.workspace_id, (item->>'id')::uuid))
                  else item
                end order by ord), '[]'::jsonb)
       from jsonb_array_elements(side.value) with ordinality as x(item, ord)))
     from jsonb_each(e.detail) as side
     where side.key in ('added', 'removed') and jsonb_typeof(side.value) = 'array')
  from public.boards b
 where b.id = e.board_id and e.kind = 'assignees'
   and (e.detail ? 'added' or e.detail ? 'removed');

-- `[Name](user:account)` becomes `[Name](team:person)`. A mention of an
-- account that no longer exists keeps its words and loses the link.
create function pg_temp.rewrite_mentions(p_body text, p_workspace_id uuid)
returns text
language plpgsql
as $$
declare
  v_account uuid;
  v_person  uuid;
begin
  for v_account in
    select distinct (m[1])::uuid
    from regexp_matches(coalesce(p_body, ''),
      '\]\(user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  loop
    v_person := public.person_of(p_workspace_id, v_account);
    if v_person is not null then
      p_body := replace(p_body, '](user:' || v_account || ')', '](team:' || v_person || ')');
    else
      p_body := regexp_replace(
        p_body, '\[([^\]\n]*)\]\(user:' || v_account || '\)', '\1', 'g');
    end if;
  end loop;
  return p_body;
end;
$$;

update public.cards c
   set description = pg_temp.rewrite_mentions(c.description, b.workspace_id)
  from public.boards b
 where b.id = c.board_id and c.description like '%](user:%';
update public.card_comments cm
   set body = pg_temp.rewrite_mentions(cm.body, b.workspace_id)
  from public.cards c join public.boards b on b.id = c.board_id
 where c.id = cm.card_id and cm.body like '%](user:%';
update public.board_messages bm
   set body = pg_temp.rewrite_mentions(bm.body, b.workspace_id)
  from public.boards b
 where b.id = bm.board_id and bm.body like '%](user:%';
update public.events e
   set detail = pg_temp.rewrite_mentions(e.detail::text, b.workspace_id)::jsonb
  from public.boards b
 where b.id = e.board_id and e.detail::text like '%](user:%';
update public.notifications n
   set body = pg_temp.rewrite_mentions(n.body, b.workspace_id)
  from public.boards b
 where b.id = n.board_id and n.body like '%](user:%';
update public.boards
   set description = pg_temp.rewrite_mentions(description, workspace_id)
 where description like '%](user:%';
update public.tags
   set description = pg_temp.rewrite_mentions(description, workspace_id)
 where description like '%](user:%';
update public.teams
   set description = pg_temp.rewrite_mentions(description, workspace_id)
 where description like '%](user:%';

-- Person teams are never deleted on their own, so the record simply
-- references them; a workspace delete removes both in one statement.
alter table public.cards
  add constraint cards_created_by_fkey foreign key (created_by) references public.teams (id),
  add constraint cards_resolved_by_fkey foreign key (resolved_by) references public.teams (id);
alter table public.lists
  add constraint lists_deleted_by_fkey foreign key (deleted_by) references public.teams (id);
alter table public.boards
  add constraint boards_retired_by_fkey foreign key (retired_by) references public.teams (id);
alter table public.events
  add constraint events_actor_id_fkey foreign key (actor_id) references public.teams (id);
alter table public.workspace_invites
  add constraint workspace_invites_invited_by_fkey
    foreign key (invited_by) references public.teams (id);
alter table public.card_assignees
  add constraint card_assignees_team_id_fkey
    foreign key (team_id) references public.teams (id) on delete cascade;

alter table public.cards enable trigger user;
alter table public.lists enable trigger user;
alter table public.boards enable trigger user;
alter table public.events enable trigger user;
alter table public.card_assignees enable trigger user;
alter table public.card_comments enable trigger user;
alter table public.board_messages enable trigger user;
alter table public.notifications enable trigger user;
alter table public.workspace_invites enable trigger user;
alter table public.tags enable trigger user;
alter table public.teams enable trigger user;

-- ---------------------------------------------------------------------
-- Writers name the signed-in account; these columns store its person
-- team in the row's workspace. A value that is already a team stays.
-- ---------------------------------------------------------------------

create function public.stamp_person()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row    jsonb := to_jsonb(new);
  v_old    jsonb;
  v_ws     uuid;
  v_column text;
  v_person uuid;
begin
  if tg_op = 'UPDATE' then v_old := to_jsonb(old); end if;
  foreach v_column in array tg_argv loop
    continue when v_row->>v_column is null
      or (v_old is not null and v_old->>v_column is not distinct from v_row->>v_column);
    v_ws := coalesce(
      (v_row->>'workspace_id')::uuid,
      (select b.workspace_id from public.boards b where b.id = (v_row->>'board_id')::uuid));
    v_person := public.person_of(v_ws, (v_row->>v_column)::uuid);
    if v_person is not null then
      new := jsonb_populate_record(new, jsonb_build_object(v_column, v_person));
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function public.stamp_person() from public, anon, authenticated;

create trigger cards_stamp_person
  before insert or update of created_by, resolved_by on public.cards
  for each row execute function public.stamp_person('created_by', 'resolved_by');
create trigger lists_stamp_person
  before insert or update of deleted_by on public.lists
  for each row execute function public.stamp_person('deleted_by');
create trigger boards_stamp_person
  before insert or update of retired_by on public.boards
  for each row execute function public.stamp_person('retired_by');
create trigger events_stamp_person
  before insert on public.events
  for each row execute function public.stamp_person('actor_id');
create trigger workspace_invites_stamp_person
  before insert or update of invited_by on public.workspace_invites
  for each row execute function public.stamp_person('invited_by');

drop policy cards_insert_edit on public.cards;
create policy cards_insert_edit on public.cards
  for insert with check (
    public.user_board_access(board_id) = 'edit'
    and created_by = public.person_of(
      (select b.workspace_id from public.boards b where b.id = cards.board_id), auth.uid())
  );

drop policy card_assignees_insert on public.card_assignees;
create policy card_assignees_insert on public.card_assignees
  for insert with check (
    exists (
      select 1 from public.cards c
      join public.boards b on b.id = c.board_id
      join public.teams t on t.workspace_id = b.workspace_id
      where c.id = card_assignees.card_id and t.id = card_assignees.team_id
        and t.kind <> 'everyone'
        and public.user_board_access(c.board_id) = 'edit')
  );

-- ---------------------------------------------------------------------
-- Functions that read the moved columns or parse mentions.
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rt_board_broadcast_join()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board   uuid;
  v_rev     bigint;
  v_topic   text;
  v_op      text;
  v_entity  text;
  v_id      uuid;
  v_row     jsonb;
  v_card    uuid;
begin
  -- Branch by table BEFORE touching any record field: plpgsql plans the
  -- whole statement, and `new.card_id` on a board_revisions row (or
  -- `new.id` on a composite-PK row) does not exist — the 42703 would
  -- abort the writer, not just the send.
  if TG_TABLE_NAME = 'board_revisions' then
    v_entity := 'revision';
    v_board  := coalesce(new.board_id, old.board_id);
    v_id     := v_board;
  else
    v_entity := case TG_TABLE_NAME
                  when 'card_tags'      then 'card_tag'
                  when 'card_assignees' then 'card_assignee'
                  else 'card_counter'
                end;
    v_card  := coalesce(new.card_id, old.card_id);
    v_board := coalesce(new.board_id, old.board_id,
                        (select c.board_id from public.cards c where c.id = v_card));
    v_id    := v_card; -- composite PK: the envelope's id is card_id
  end if;

  -- A dead board (a board DELETE cascading this row away) has no topic
  -- left: skip, the 0032/0130 pattern.
  if v_board is null
     or not exists (select 1 from public.boards b where b.id = v_board) then
    return null;
  end if;

  -- The committed revision: 0032's bump trigger (board_revisions_*,
  -- name order before this trigger) has already run in this
  -- transaction — read the table, never cache. board_revisions rows
  -- ARE the bump: their own value is the rev.
  if TG_TABLE_NAME = 'board_revisions' then
    v_rev := coalesce(new.revision, old.revision);
  else
    select br.revision into v_rev
    from public.board_revisions br
    where br.board_id = v_board;
  end if;
  if v_rev is null then
    return null; -- no revision row, no catch-up cursor to serve
  end if;

  -- The live topic: 0128's coalesce-1 read, inline (the trigger
  -- functions are trigger-only and revoke EXECUTE).
  select 'board:' || v_board || ':' || coalesce((
    select tv.version from public.realtime_topic_versions tv
    where tv.scope = 'board' and tv.scope_id = v_board
  ), 1)
  into v_topic;

  if TG_OP = 'DELETE' then
    v_op := 'delete';
    -- 0137: the join tables carry OLD's row — the fold needs the
    -- pairing columns (tag_id / team_id) a bare card_id cannot place.
    -- The column lists are the pinned insert/update sets, read from
    -- OLD (the row as it left). board_revisions/card_counters keep the
    -- bare id: their deletes are a board's death or a card cascade,
    -- both placed by id alone (see the header).
    if TG_TABLE_NAME = 'card_tags' then
      v_row := jsonb_build_object(
        'card_id', old.card_id,
        'tag_id',  old.tag_id,
        'board_id', old.board_id);
    elsif TG_TABLE_NAME = 'card_assignees' then
      v_row := jsonb_build_object(
        'card_id',     old.card_id,
        'team_id',     old.team_id,
        'board_id',    old.board_id,
        'assigned_at', old.assigned_at);
    end if;
  else
    v_op := lower(TG_OP);
    if TG_TABLE_NAME = 'card_tags' then
      v_row := jsonb_build_object(
        'card_id', new.card_id,
        'tag_id',  new.tag_id,
        'board_id', new.board_id);
    elsif TG_TABLE_NAME = 'card_assignees' then
      v_row := jsonb_build_object(
        'card_id',     new.card_id,
        'team_id',     new.team_id,
        'board_id',    new.board_id,
        'assigned_at', new.assigned_at);
    elsif TG_TABLE_NAME = 'card_counters' then
      v_row := jsonb_build_object(
        'card_id',         new.card_id,
        'board_id',        new.board_id,
        'comment_count',   new.comment_count,
        'last_comment_at', new.last_comment_at);
    else -- board_revisions
      v_row := jsonb_build_object(
        'board_id', new.board_id,
        'revision', new.revision);
    end if;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', v_entity, 'id', v_id, 'op', v_op, 'rev', v_rev)
        || case when v_row is null then '{}'::jsonb
                else jsonb_build_object('row', v_row) end,
      v_op, v_topic, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_create_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_list_id  uuid;
  v_board_id uuid;
  v_pos      double precision;
  v_new_id   uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_list_id := (p_arg->>'list_id')::uuid;
  select l.board_id into v_board_id from public.lists l where l.id = v_list_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'list not found or no access', jsonb_build_object('entity', 'list')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'create_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  -- View-only members get a precise error instead of an RLS crash.
  if public.user_board_access(v_board_id) = 'view' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;

  -- Idempotent create (#144): this client_op already minted a card for
  -- this user — the create is a RETRY (offline queue replay, a lost
  -- ACK). Answer with the existing row, wherever it has moved since; no
  -- second write, no second 'created' event. RLS scopes the read to the
  -- caller's visible cards and created_by pins it to their own.
  if p_arg ? 'client_op' and nullif(p_arg->>'client_op', '') is not null then
    select c.id into v_new_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
      and c.created_by = public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), p_user_id)
    limit 1;
    if v_new_id is not null then
      return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_new_id));
    end if;
  end if;

  -- Atomic append: concurrent creators serialize on the list_seq row,
  -- so parallel calls can never land on the same position — and the
  -- allocation rides this call's transaction (a failed insert rolls
  -- the sequence back with it, no gaps).
  v_pos := public.allocate_card_position(v_list_id);
  if p_arg ? 'priority' and nullif(p_arg->>'priority', '') is not null
     and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
    perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
  end if;
  insert into public.cards (board_id, list_id, title, description, position, priority, created_by, client_op)
  values (v_board_id, v_list_id, left(coalesce(p_arg->>'title', 'Untitled'), 200),
          left(coalesce(p_arg->>'description', ''), 8000), v_pos,
          nullif(p_arg->>'priority', ''), p_user_id,
          -- The web's provisional-create identity stamp (0012): the
          -- sync engine's echo retires the op by it.
          case when p_arg ? 'client_op' then (p_arg->>'client_op')::uuid end)
  -- The race the fast path cannot see: two sends of the same client_op
  -- in flight at once (a crashed drainer's replacement tab). The
  -- partial unique index collapses them into one row; the loser reads
  -- the winner's id back out below.
  on conflict (client_op) where client_op is not null do nothing
  returning id into v_new_id;
  if v_new_id is not null then
    -- (the 'created' card event right below IS the log row — activity's duplicate is gone)
    perform public.log_event(p_user_id, 'created', 'card', v_new_id, v_board_id, v_new_id,
            jsonb_build_object('title', left(coalesce(p_arg->>'title', 'Untitled'), 200),
                               'list', (select l.name from public.lists l where l.id = v_list_id)));
  else
    -- Lost the ON CONFLICT race: the row exists now — hand it back
    -- exactly like the fast path does.
    select c.id into v_new_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
      and c.created_by = public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), p_user_id)
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_new_id));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_update_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id  uuid;
  v_board_id uuid;
  v_title    text;
  v_prio     text;
  v_desc     text;
  v_prev     uuid[];
  v_push     jsonb := '[]'::jsonb;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_card_id := (p_arg->>'card_id')::uuid;
  -- The web's provisional echo (0012): a card opened mid-provisional can
  -- still carry its temp id — the durable row (same client_op) is
  -- already in the database. RLS gates the fallback to visible cards.
  if not exists (select 1 from public.cards c where c.id = v_card_id)
     and p_arg ? 'client_op' then
    select c.id into v_card_id
    from public.cards c
    where c.client_op = (p_arg->>'client_op')::uuid
    limit 1;
  end if;
  -- A guarded edit locks the row first (see mcp_move_card: its own
  -- statement, so a viewer is still answered READ_ONLY).
  if p_arg ? 'expected' then
    perform 1 from public.cards c where c.id = v_card_id for update;
  end if;
  select c.board_id, c.title, coalesce(c.priority, ''), c.description
  into v_board_id, v_title, v_prio, v_desc
  from public.cards c where c.id = v_card_id;
  if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'update_card', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;

  -- The offline conflict guard (#257, ADR-0025 amending ADR-0022 point
  -- 2): a queued edit never silently overrides a teammate's. For each
  -- field being changed the caller may state the value they saw
  -- (`expected`); when the row's current value differs from BOTH that
  -- and the new value, the teammate's change stays and the caller is
  -- asked. Fields not being changed are never compared (different
  -- fields merge), and a caller that saw the current value — or a
  -- teammate that already wrote the new value — proceeds as before.
  -- Null and '' read alike for descriptions (the null -> '' edit IS a
  -- change for the trail, but they are visually one value to the person
  -- who queued the edit).
  if p_arg ? 'expected' then
    if p_arg ? 'title' and p_arg->'expected' ? 'title'
       and v_title is distinct from left(coalesce(p_arg->'expected'->>'title', ''), 200)
       and v_title is distinct from left(coalesce(p_arg->>'title', ''), 200) then
      perform public.orb_raise('CONFLICT',
        'Someone else renamed this card while you were offline — it kept their title',
        jsonb_build_object('entity', 'card', 'field', 'title'));
    end if;
    if p_arg ? 'description' and p_arg->'expected' ? 'description'
       and coalesce(v_desc, '') is distinct from left(coalesce(p_arg->'expected'->>'description', ''), 8000)
       and coalesce(v_desc, '') is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.orb_raise('CONFLICT',
        'Someone else changed this card''s description while you were offline — it kept their text',
        jsonb_build_object('entity', 'card', 'field', 'description'));
    end if;
    if p_arg ? 'priority' and p_arg->'expected' ? 'priority'
       and v_prio is distinct from coalesce(nullif(p_arg->'expected'->>'priority', ''), '')
       and v_prio is distinct from coalesce(nullif(p_arg->>'priority', ''), '') then
      perform public.orb_raise('CONFLICT',
        'Someone else changed this card''s priority while you were offline — it kept their choice',
        jsonb_build_object('entity', 'card', 'field', 'priority'));
    end if;
  end if;

  if p_arg ? 'title' then
    update public.cards set title = left(p_arg->>'title', 200) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if left(p_arg->>'title', 200) is distinct from v_title then
      perform public.log_event(p_user_id, 'renamed', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', v_title, 'to', left(p_arg->>'title', 200)));
    end if;
  end if;
  if p_arg ? 'description' then
    update public.cards set description = left(coalesce(p_arg->>'description', ''), 8000) where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    -- The trail renders the diff only for string snapshots (0063), and a
    -- null -> '' edit IS a change (the app compared against null too).
    if v_desc is distinct from left(coalesce(p_arg->>'description', ''), 8000) then
      perform public.log_event(p_user_id, 'description', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', coalesce(v_desc, ''), 'to', left(coalesce(p_arg->>'description', ''), 8000)));
      -- Mention backlinks: cards cited in the new description get a
      -- 'mentioned' row in their own trail (the host card is the
      -- dedupe anchor). Best effort in the app — failures never broke
      -- the write, so they must not here either (L4 rule 5).
      begin
        perform public.log_card_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
        perform public.log_board_mentions(left(coalesce(p_arg->>'description', ''), 8000), 'description', v_board_id, v_card_id, v_card_id);
      exception when others then
        raise warning 'update_card description backlinks failed: %', sqlerrm;
      end;
    end if;
    -- Description mentions: everyone @referenced in the description.
    -- The app notified on EVERY description-carrying update — changed
    -- or not (the drawer re-saves the field) — so the guard matches.
    -- Derived from the card row this op just wrote, by its definer
    -- writer. Best effort too.
    begin
      v_push := v_push || public.notify_card_description_mentions(v_card_id);
    exception when others then
      raise warning 'update_card mention notifications failed: %', sqlerrm;
    end;
  end if;
  if p_arg ? 'priority' then
    if nullif(p_arg->>'priority', '') is not null
       and p_arg->>'priority' not in ('low', 'medium', 'high', 'urgent') then
      perform public.orb_raise('VALIDATION', 'priority must be one of low, medium, high, urgent (or empty)');
    end if;
    update public.cards set priority = nullif(p_arg->>'priority', '') where id = v_card_id;
    if not found then perform public.orb_raise(public.mcp_write_code(v_board_id), public.mcp_write_error(v_board_id, 'Card'), jsonb_build_object('entity', 'card')); end if;
    if coalesce(p_arg->>'priority', '') is distinct from v_prio then
      perform public.log_event(p_user_id, 'priority', 'card', v_card_id, v_board_id, v_card_id,
              jsonb_build_object('from', nullif(v_prio, ''), 'to', nullif(p_arg->>'priority', '')));
    end if;
  end if;
  -- Tags: replace the linked set (the tags themselves are shared rows).
  -- One transaction: a failure anywhere rolls the delete back, so the
  -- card never loses the tags it had (the bug this card fixes).
  if p_arg ? 'tag_ids' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    select coalesce(array_agg(ct.tag_id order by ct.tag_id), '{}'::uuid[]) into v_prev
    from public.card_tags ct where ct.card_id = v_card_id;
    delete from public.card_tags where card_id = v_card_id;
    insert into public.card_tags (card_id, tag_id)
    select distinct v_card_id, x::uuid
    from jsonb_array_elements_text(p_arg->'tag_ids') as x
    where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      -- Tags are workspace vocabulary: only this card's workspace's
      -- tags may be attached (round-3: cross-workspace injection).
      and exists (
        select 1 from public.tags t
        where t.id = x::uuid
          and t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id)
      );
    -- Timeline: tags added / removed — ids + name snapshots. This
    -- event was missing from MCP entirely (0058); the web app logs
    -- the same shape.
    if exists (
         select 1 from public.card_tags ct
         where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
       )
        or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_tags ct
           where ct.card_id = v_card_id and ct.tag_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'tags', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', ct.tag_id, 'name', t.name) order by ct.tag_id)
          from public.card_tags ct
          join public.tags t on t.id = ct.tag_id
          where ct.card_id = v_card_id and not (ct.tag_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.tags t
          where t.id = any (v_prev)
            and not exists (
              select 1 from public.card_tags ct
              where ct.card_id = v_card_id and ct.tag_id = t.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  -- Assignees: replace-set semantics, exactly like the app's updateCard.
  if p_arg ? 'assignees' then
    select c.board_id into v_board_id from public.cards c where c.id = v_card_id;
    if v_board_id is null then perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card')); end if;
    -- Remember who is assigned now, so only NEWLY added teams notify.
    select coalesce(array_agg(a.team_id order by a.team_id), '{}'::uuid[]) into v_prev
    from public.card_assignees a where a.card_id = v_card_id;
    delete from public.card_assignees where card_id = v_card_id;
    insert into public.card_assignees (card_id, team_id)
    select distinct v_card_id, t.id
    from jsonb_array_elements_text(p_arg->'assignees') as x
    -- A person or a group of this card's workspace.
    join public.teams t on t.id::text = lower(x) and t.kind <> 'everyone'
    where t.workspace_id = (select b.workspace_id from public.boards b where b.id = v_board_id);
    -- The app notifies people newly assigned (never the actor
    -- themselves) and web-pushes each row; the push fan-out is the web
    -- wrapper's job, so the inserted rows ride the result. Derived from
    -- the card's assignee rows by their definer writer. Best effort: a
    -- notification failure never broke the app's write.
    begin
      v_push := v_push || public.notify_new_assignees(v_card_id, v_prev);
    exception when others then
      raise warning 'update_card assignment notifications failed: %', sqlerrm;
    end;
    -- Timeline: who got assigned / unassigned — ids + name snapshots
    -- (0058: chips resolve the CURRENT name by id; the snapshot is the
    -- fallback). Only logged when the replace actually changed the set.
    if exists (
         select 1 from public.card_assignees a
         where a.card_id = v_card_id and not (a.team_id = any (v_prev))
       )
        or exists (
         select 1
         from unnest(v_prev) as x
         where not exists (
           select 1 from public.card_assignees a
           where a.card_id = v_card_id and a.team_id = x
         )
       ) then
      perform public.log_event(p_user_id, 'assignees', 'card', v_card_id, v_board_id, v_card_id, jsonb_build_object(
        'added', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.card_assignees a
          join public.teams t on t.id = a.team_id
          where a.card_id = v_card_id and not (a.team_id = any (v_prev))
        ), '[]'::jsonb),
        'removed', coalesce((
          select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.id)
          from public.teams t
          where t.id = any (v_prev)
            and not exists (
              select 1 from public.card_assignees a
              where a.card_id = v_card_id and a.team_id = t.id
            )
        ), '[]'::jsonb)
      ));
    end if;
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object('card_id', v_card_id) || coalesce((select jsonb_build_object('title', c.title, 'priority', c.priority, 'description', c.description) from public.cards c where c.id = v_card_id), '{}'::jsonb),
    -- The loud rows this op's writers just inserted (web push fan-out;
    -- the edge function only serialises "data", so agents never see
    -- this).
    'notifications', v_push);

end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_new_assignees(p_card_id uuid, p_prev uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_added    uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id into v_board_id from public.cards c where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- Every seat of a newly assigned team: a person's own, or a group's.
  select coalesce(array_agg(distinct tm.user_id), '{}'::uuid[]) into v_added
  from public.card_assignees a
  join public.team_members tm on tm.team_id = a.team_id
  where a.card_id = p_card_id
    and tm.user_id is distinct from auth.uid()
    and not (a.team_id = any (coalesce(p_prev, '{}'::uuid[])))
    -- a note only reaches someone who can see the board
    and public.user_board_access_for(v_board_id, tm.user_id) is not null;
  if array_length(v_added, 1) is null then
    return '[]'::jsonb;
  end if;

  insert into public.notifications (user_id, kind, card_id, board_id, actor_id)
  select t, 'assignment', p_card_id, v_board_id, auth.uid()
  from unnest(v_added) as t;

  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'assignment', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', null)
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_added) as t;
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_comment_mentions(p_comment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_card_id   uuid;
  v_board_id  uuid;
  v_body      text;
  v_followers uuid[];
  v_res       jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select cm.card_id, c.board_id, cm.body
  into v_card_id, v_board_id, v_body
  from public.card_comments cm
  join public.cards c on c.id = cm.card_id
  where cm.id = p_comment_id
    and cm.user_id = auth.uid()
    and cm.deleted_at is null;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'comment not found or no access', jsonb_build_object('entity', 'comment'));
  end if;
  if public.user_board_access(v_board_id) is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  -- The card's followers (creator + assignees) ride the level default.
  select coalesce(array_agg(f.uid), '{}'::uuid[]) into v_followers
  from (
    select public.account_of(c.created_by) as uid from public.cards c where c.id = v_card_id
    union
    select tm.user_id from public.card_assignees a
    join public.team_members tm on tm.team_id = a.team_id
    where a.card_id = v_card_id
  ) f
  where f.uid is not null;

  v_res := public.notify_chat_mentions(auth.uid(), v_board_id, v_card_id, v_body, v_followers);

  -- The rows the comment justifies, from the resolver's own sets.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select (r->>'user_id')::uuid, r->>'kind', v_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from jsonb_array_elements(coalesce(v_res->'loud', '[]'::jsonb)
                            || coalesce(v_res->'quiet', '[]'::jsonb)) as r;

  return jsonb_build_object(
    'loud', v_res->'loud',
    'withheld_users', v_res->'withheld_users',
    'withheld_teams', v_res->'withheld_teams');
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_card_description_mentions(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
  v_body     text;
  v_all      boolean;
  v_targets  uuid[];
  v_rows     jsonb;
begin
  if auth.uid() is null then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select c.board_id, c.description
  into v_board_id, v_body
  from public.cards c
  where c.id = p_card_id;
  if v_board_id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if public.user_board_access(v_board_id) is distinct from 'edit' then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  v_all := v_body ~* '\]\(all:everyone\)';

  -- The audience (a pure read — WITH is safe on the read side): the
  -- description's mention targets who can see the board, minus the
  -- author, each at their own per-card level.
  with
    direct as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind = 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    teamies as (
      select distinct tm.user_id as uid
      from regexp_matches(coalesce(v_body, ''),
                          '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      join public.teams t on t.id = (m[1])::uuid and t.kind <> 'person'
      join public.team_members tm on tm.team_id = t.id
    ),
    audience as (
      -- The audience is ONLY the mention targets (an @all alone
      -- addresses nobody here) — minus the author.
      select u.uid,
             exists (select 1 from direct d where d.uid = u.uid) as is_direct,
             exists (select 1 from teamies t where t.uid = u.uid) as is_team
      from (select uid from direct union select uid from teamies) u
      where u.uid is distinct from auth.uid()
    ),
    accessible as (
      -- A mention that lands on someone who cannot see the board must
      -- not notify (the app's filterInaccessible).
      select a.uid, a.is_direct, a.is_team,
             coalesce(public.chat_audience_level(v_board_id, p_card_id, a.uid),
                      'mentions_team') as level
      from audience a
      where public.user_board_access_for(v_board_id, a.uid) is not null
    )
  select coalesce(array_agg(c.uid order by c.uid), '{}'::uuid[])
  into v_targets
  from accessible c
  where c.level <> 'none'
    and (c.is_direct or v_all or (c.is_team and c.level in ('mentions_team', 'all')));

  if array_length(v_targets, 1) is null then
    return '[]'::jsonb;
  end if;

  -- The rows the description justifies.
  insert into public.notifications (user_id, kind, card_id, board_id, actor_id, body)
  select t, 'mention', p_card_id, v_board_id, auth.uid(),
         left(coalesce(v_body, ''), 200)
  from unnest(v_targets) as t;

  -- The inserted rows, as descriptors for the web push fan-out.
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
           'board_id', v_board_id, 'actor_id', auth.uid(), 'subject_id', null,
           'subject_team_id', null, 'body', left(coalesce(v_body, ''), 200))
         order by t), '[]'::jsonb)
  into v_rows
  from unnest(v_targets) as t;
  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_chat_mentions(p_actor_id uuid, p_board_id uuid, p_card_id uuid, p_body text, p_followers uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_all     boolean;
  v_targets uuid[];
  v_quiet   uuid[];
  v_ws      uuid;
  v_rows    jsonb;
begin
  -- The acting user is the JWT subject (ADR-5).
  if not public.mcp_caller_ok(p_actor_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- The click target must belong to the board the mention is scoped to.
  if p_card_id is not null and not exists (
    select 1 from public.cards c where c.id = p_card_id and c.board_id = p_board_id
  ) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;

  select b.workspace_id into v_ws from public.boards b where b.id = p_board_id;
  if v_ws is null then
    return jsonb_build_object('loud', '[]'::jsonb, 'quiet', '[]'::jsonb,
                               'withheld_users', '[]'::jsonb,
                               'withheld_teams', '[]'::jsonb);
  end if;

  v_all := exists (select 1 from public.parse_mentions(p_body) pm where pm.kind = 'all');

  -- The audience (a pure read — WITH is safe on the read side):
  -- workspace members who can see the board, minus the author. The loud
  -- and quiet target sets are resolved in ONE statement (a WITH is
  -- scoped to a single query).
  with
    mentioned as (
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind = 'person'
      where pm.kind = 'team'
    ),
    mentioned_teams as (
      select distinct pm.ref from public.parse_mentions(p_body) pm
      join public.teams t on t.id = pm.ref and t.kind <> 'person'
      where pm.kind = 'team'
    ),
    audience as (
      select wm.user_id as uid
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and wm.user_id is distinct from p_actor_id
        -- the recipient probe answers exactly the board-visibility rules
        and public.user_board_access_for(p_board_id, wm.user_id) is not null
    ),
    resolved as (
      select a.uid,
             exists (select 1 from public.team_members tm
                     join mentioned m on m.ref = tm.team_id
                     where tm.user_id = a.uid) as is_direct,
             exists (select 1 from public.team_members tm
                     join mentioned_teams mt on mt.ref = tm.team_id
                     where tm.user_id = a.uid) as is_team,
             -- The level (the app's chatLevelFor): the audience member's
             -- saved pref through chat_audience_level (0110) — a saved
             -- pref always wins; the default rides follower status.
             coalesce(public.chat_audience_level(p_board_id, p_card_id, a.uid),
                      case when a.uid = any (coalesce(p_followers, '{}'::uuid[]))
                           then 'all' else 'mentions_team' end) as level
      from audience a
    )
  select coalesce(array_agg(r.uid order by r.uid) filter (where r.level <> 'none'
                     and (r.is_direct or v_all or (r.is_team and r.level in ('mentions_team', 'all')))),
                  '{}'::uuid[]),
         coalesce(array_agg(r.uid order by r.uid) filter (where r.level = 'all'
                     and not (r.is_direct or v_all or r.is_team)),
                  '{}'::uuid[])
  into v_targets, v_quiet
  from resolved r;

  -- The withheld report: mentioned people who cannot see the board,
  -- and mentioned teams with no accessible member at all.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(x.name, 'someone'))
           order by x.ref), '[]'::jsonb)
  into v_rows
  from (
    select distinct t.account_id as ref,
           -- The name only for a workspace the caller belongs to.
           case when exists (
             select 1 from public.workspace_members me
             where me.user_id = p_actor_id and me.workspace_id = t.workspace_id
           ) then t.name end as name
    from public.parse_mentions(p_body) pm
    join public.teams t on t.id = pm.ref and t.kind = 'person'
    where pm.kind = 'team' and t.account_id is not null and t.account_id <> p_actor_id
  ) x
  where not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws
      and wm.user_id = x.ref
      and (
        exists (select 1 from public.board_access ba
                where ba.board_id = p_board_id and ba.user_id = x.ref)
        or exists (select 1 from public.boards b
                   where b.id = p_board_id and b.owner_id = x.ref)
        or wm.role in ('owner', 'admin')
        or exists (select 1 from public.team_members tm
                   join public.board_team_access bta on bta.team_id = tm.team_id
                   where bta.board_id = p_board_id and tm.user_id = x.ref)
      ));

  return jsonb_build_object(
    'loud', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'mention', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_targets) as t), '[]'::jsonb),
    'quiet', coalesce((
      select jsonb_agg(jsonb_build_object(
               'user_id', t, 'kind', 'chat', 'card_id', p_card_id,
               'board_id', p_board_id, 'actor_id', p_actor_id,
               'subject_id', null, 'subject_team_id', null,
               'body', left(coalesce(p_body, ''), 200))
             order by t)
      from unnest(v_quiet) as t), '[]'::jsonb),
    'withheld_users', v_rows,
    'withheld_teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.ref, 'name', coalesce(te.name, 'a team')) order by x.ref)
      from (select distinct ref from public.parse_mentions(p_body) pm
            where pm.kind = 'team'
              and not exists (select 1 from public.teams pt
                              where pt.id = pm.ref and pt.kind = 'person')) x
      left join public.teams te on te.id = x.ref
        -- Same visibility restatement for the team's name (the teams
        -- policy: a member of its workspace): a team the caller
        -- cannot see reads as 'a team'.
        and exists (
          select 1 from public.workspace_members me
          where me.user_id = p_actor_id
            and me.workspace_id = te.workspace_id
        )
      -- A team is withheld when NO member of it can see the board.
      where not exists (
        select 1 from public.team_members tm
        join public.workspace_members wm
          on wm.user_id = tm.user_id and wm.workspace_id = v_ws
        where tm.team_id = x.ref
          and (
            exists (select 1 from public.board_access ba
                    where ba.board_id = p_board_id and ba.user_id = tm.user_id)
            or exists (select 1 from public.boards b
                       where b.id = p_board_id and b.owner_id = tm.user_id)
            or wm.role in ('owner', 'admin')
            or exists (select 1 from public.board_team_access bta
                       join public.team_members tm2 on tm2.team_id = bta.team_id
                       where bta.board_id = p_board_id and tm2.user_id = tm.user_id)
          )
      )
    ), '[]'::jsonb));

end;
$function$;

CREATE OR REPLACE FUNCTION public.parse_mentions(p_body text)
 RETURNS TABLE(kind text, ref uuid, num bigint, raw text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- Mention chips: [Platform](team:<uuid>), a person or a group.
  select 'team', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- The @all broadcast: [All](all:everyone), any label, any case.
  select 'all', null::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''), '\]\(all:everyone\)', 'gi') as m
  union all
  -- Card citations: [#Title](card:<uuid>).
  select 'card', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Board citations: [a board](board:<uuid>).
  select 'board', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Tag chips: [bug](tag:<uuid>).
  select 'tag', (m[1])::uuid, null::bigint, m[0]
  from regexp_matches(coalesce(p_body, ''),
                      '\]\(tag:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
  union all
  -- Same-board #N references (plain text — the renderer's pre-pass
  -- linkifies at display time). The same two protections as the
  -- pre-pass: never inside an existing [label](href) span, and the
  -- lead character may not be /, a word char or & (no URLs, no code).
  select 'number', null::uuid, (m[2])::bigint, m[0]
  from regexp_matches(
         regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([^)\n]*\)', '', 'g'),
         '(^|[^/\w&])#([0-9]+)', 'g') as m
$function$;

CREATE OR REPLACE FUNCTION public.log_card_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid DEFAULT NULL::uuid, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_board_name text;
  v_card_title text;
  v_snippet text;
  v_actor uuid;
  v_count integer := 0;
  v_mentioned record;
begin
  -- The actor is whoever the caller's JWT says they are — never a
  -- parameter a client could forge.
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;  -- nothing citable without a place or an identity
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;  -- comments need their message anchor; descriptions use the host card
  end if;
  -- The anchor must be REAL: a forged p_source_id could otherwise hang
  -- a trail row on an invented message. The source must also sit where
  -- the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.board_messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.card_comments cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_board_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;

  -- Display-ready snippet: chips flatten to '…' so the preview reads as
  -- prose, not markup.
  v_snippet := left(
    regexp_replace(
      regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([a-z-]+:[0-9a-f-]+\)', '…', 'g'),
      '\s+', ' ', 'g'),
    120);

  for v_mentioned in
    -- Both citation forms: cross-board card:<uuid> links, and the #
    -- menu's same-board #N (plain text — the renderer's reference
    -- pre-pass linkifies it at display time; only numbers that exist
    -- on the mention's board resolve, exactly like the pre-pass).
    select distinct mc.id, mc.board_id
    from (
      select m[1]::uuid as cid
      from regexp_matches(coalesce(p_body, ''),
                          '\]\(card:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
      union
      select c.id as cid
      from regexp_matches(
             -- Same protections as the renderer's pre-pass: never
             -- inside an existing [label](href) span, and the same
             -- lead-character rule (no URLs, no code).
             regexp_replace(coalesce(p_body, ''), '\[[^\]\n]*\]\([^)\n]*\)', '', 'g'),
             '(^|[^/\w&])#(\d+)', 'g') as m
      join public.cards c
        on c.board_id = p_board_id
       and c.number = m[2]::int
    ) ids
    join public.cards mc on mc.id = ids.cid
    -- A comment/description mentioning its own host card is not news —
    -- the comment already sits in that card's trail.
    where mc.id is distinct from p_card_id
  loop
    -- The actor must be able to see the mentioned card's board. Inside
    -- mcp_exec the transaction-local jwt claims make auth.uid() the
    -- PAT's user; from the app it is the session user.
    if public.user_board_access(v_mentioned.board_id) is null then
      continue;
    end if;
    -- Idempotent: a retried call for the same source does not duplicate
    -- the trail row (same card, same source anchor, same actor).
    if exists (
      select 1 from public.events e
      where e.card_id = v_mentioned.id
        and e.kind = 'mentioned'
        and e.actor_id = public.person_of((select b.workspace_id from public.boards b where b.id = v_mentioned.board_id), v_actor)
        and coalesce(e.detail->>'message_id', e.detail->>'comment_id', e.detail->>'card_id') = p_source_id::text
    ) then
      continue;
    end if;
    perform public.log_event(
      v_actor, 'mentioned', 'card', v_mentioned.id, v_mentioned.board_id, v_mentioned.id,
      jsonb_build_object(
        'where', p_where,
        'board_id', p_board_id,
        'board_name', coalesce(v_board_name, 'a board'),
        'snippet', v_snippet
      ) || case
        when p_where = 'chat' then jsonb_build_object('message_id', p_source_id)
        when p_where = 'comment' then jsonb_build_object(
          'comment_id', p_source_id,
          'card_id', p_card_id,
          'card_title', coalesce(v_card_title, 'a card'))
        else jsonb_build_object(
          'card_id', p_card_id,
          'card_title', coalesce(v_card_title, 'a card'))
      end
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.log_board_mentions(p_body text, p_where text, p_board_id uuid, p_card_id uuid DEFAULT NULL::uuid, p_source_id uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_person uuid;
  v_actor_name text;
  v_source_name text;
  v_card_title text;
  v_count integer := 0;
  v_target record;
  v_msg text;
  v_hash text;
  v_op uuid;
begin
  v_actor := auth.uid();
  if p_where not in ('chat', 'comment', 'description') then
    raise exception 'unknown mention source: %', p_where;
  end if;
  if v_actor is null or p_board_id is null then
    return 0;
  end if;
  if (p_where in ('comment', 'description') and p_card_id is null)
     or (p_where in ('chat', 'comment') and p_source_id is null) then
    return 0;
  end if;
  -- The anchor must be real and sit where the caller says it does.
  if p_where = 'chat' then
    if not exists (
      select 1 from public.board_messages m
      where m.id = p_source_id and m.board_id = p_board_id and m.deleted_at is null
    ) then
      return 0;
    end if;
  elsif p_where = 'comment' then
    if not exists (
      select 1 from public.card_comments cm
      where cm.id = p_source_id and cm.card_id = p_card_id and cm.deleted_at is null
    ) then
      return 0;
    end if;
  else
    if not exists (select 1 from public.cards c where c.id = p_card_id) then
      return 0;
    end if;
  end if;

  select name into v_source_name from public.boards where id = p_board_id;
  if p_card_id is not null then
    select title into v_card_title from public.cards where id = p_card_id;
  end if;
  -- The actor's display name (email prefix as the fallback) — the body
  -- names who mentioned the board, not just the chat header.
  select coalesce(nullif(p.display_name, ''), split_part(p.email, '@', 1))
    into v_actor_name
    from public.profiles p
   where p.id = v_actor;
  v_actor_name := coalesce(v_actor_name, 'someone');

  -- The backlinks are system-authored (0118): exempt from the message
  -- creation limit for this loop only. The flag wraps the whole loop —
  -- a reset between the insert and FOUND would clobber it — and is
  -- transaction-local, so the caller's own writes still count.
  perform set_config('orbit.rate_exempt', 'on', true);
  for v_target in
    select distinct b.id, b.name, b.workspace_id
    from regexp_matches(coalesce(p_body, ''),
                        '\]\(board:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') as m
    join public.boards b on b.id = m[1]::uuid
    -- A board mentioned in its own chat is not news.
    where b.id is distinct from p_board_id
  loop
    -- Posting to a board's chat needs edit access there.
    if public.user_board_access(v_target.id) is distinct from 'edit' then
      continue;
    end if;

    v_person := public.person_of(v_target.workspace_id, v_actor);

    -- The board label is neutral ("a board"): the renderer resolves the
    -- real name for viewers who can reach it — the name is NOT stored in
    -- the body, because every member of this board reads the raw text.
    -- The ?m/?c/?e suffixes thread the source anchor to the chip click.
    v_msg := case p_where
      when 'chat' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in the [a board](board:' || p_board_id || '?m=' || p_source_id || ') chat'
      when 'comment' then
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in a comment on [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?c=' || p_source_id || ')'
      else
        '[@' || v_actor_name || '](team:' || v_person || ') mentioned this board in [#' || coalesce(v_card_title, 'a card') || '](card:' || p_card_id || '?e=description)'
    end;

    -- Deterministic client_op: one backlink message per (source, target)
    -- pair, however many retries or re-edits follow. ON CONFLICT is the
    -- atomic backstop on top of the exists check — concurrent callers
    -- can no longer double-post.
    v_hash := md5('board-mention:' || p_where || ':' || coalesce(p_source_id::text, '') || ':' || v_target.id::text);
    v_op := substr(v_hash, 1, 8) || '-' || substr(v_hash, 9, 4) || '-' ||
            substr(v_hash, 13, 4) || '-' || substr(v_hash, 17, 4) || '-' ||
            substr(v_hash, 21, 12);

    insert into public.board_messages (board_id, user_id, body, seq, client_op)
    values (v_target.id, v_actor, v_msg,
            public.allocate_chat_seq('board_message', v_target.id), v_op)
    on conflict (client_op) where client_op is not null do nothing;
    if found then
      v_count := v_count + 1;
    end if;
  end loop;
  perform set_config('orbit.rate_exempt', '', true);

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tag_event_rows(p_tag_id uuid, p_query text DEFAULT ''::text, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 30, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(payload order by created_at desc, event_id desc), '[]'::jsonb)
  from (
    -- Mentions (chat, comment, description) — one event row each, the
    -- display snapshots written at mention time.
    select jsonb_build_object(
             'kind', e.detail->>'where',
             'board_id', e.board_id,
             'board_name', b.name,
             'message_id', case when e.detail->>'where' = 'chat'
                          then e.entity_id::text end,
             'card_id', (e.detail->>'card_id'),
             'card_title', coalesce(e.detail->>'card_title', 'a card'),
             'comment_id', case when e.detail->>'where' = 'comment'
                           then e.entity_id::text end,
             'author', coalesce(p.name, 'Someone'),
             'avatar_url', p.photo,
             'snippet', coalesce(e.detail->>'snippet', ''),
             'created_at', e.created_at
           ) as payload,
           e.created_at as created_at,
           e.id as event_id
    from public.events e
    join public.boards b on b.id = e.board_id
    left join public.teams p on p.id = e.actor_id
    where e.kind = 'tag-mention'
      and e.tag_ids && ARRAY[p_tag_id]
      and (coalesce(p_query, '') = '' or e.detail->>'snippet' ilike '%' || p_query || '%')
      and (p_from is null or e.created_at >= p_from)
      and (p_to is null or e.created_at <= p_to)

    union all
    -- Tagged / untagged: the 'tags' events' added and removed arms,
    -- expanded per chip. Left join: a deleted card's history keeps its
    -- capsule row with its write-time title (the 0058 lesson).
    select jsonb_build_object(
             'kind', case when arms.side = 'added' then 'tagged' else 'untagged' end,
             'board_id', e.board_id,
             'board_name', b.name,
             'card_id', e.card_id,
             'card_title', coalesce(c.title, e.detail->>'card_title', 'a card'),
             'author', coalesce(p.name, 'Someone'),
             'avatar_url', p.photo,
             'snippet', coalesce(c.title, e.detail->>'card_title', 'a card'),
             'created_at', e.created_at
           ) as payload,
           e.created_at as created_at,
           e.id as event_id
    from public.events e
    join public.boards b on b.id = e.board_id
    left join public.cards c on c.id = e.card_id
    left join public.teams p on p.id = e.actor_id
    cross join lateral (
      select 'added' as side
      where exists (
        select 1 from jsonb_array_elements(coalesce(e.detail->'added', '[]'::jsonb)) el
        where el->>'id' = p_tag_id::text
      )
      union all
      select 'removed'
      where exists (
        select 1 from jsonb_array_elements(coalesce(e.detail->'removed', '[]'::jsonb)) el
        where el->>'id' = p_tag_id::text
      )
    ) arms
    where e.kind = 'tags'
      and e.tag_ids && ARRAY[p_tag_id]
      and (coalesce(p_query, '') = '' or coalesce(c.title, '') ilike '%' || p_query || '%')
      and (p_from is null or e.created_at >= p_from)
      and (p_to is null or e.created_at <= p_to)

    -- The identity id tie-breaks: same-second events page
    -- deterministically (offset pagination would otherwise shuffle
    -- tied rows between pages).
    order by created_at desc, event_id desc
    limit least(greatest(coalesce(p_limit, 30), 1), 100)
    offset greatest(coalesce(p_offset, 0), 0)
  ) rows;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_card_events(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card_id uuid;
  v_cur text;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- The card's activity timeline: created, renamed, priority changes,
  -- description edits, list moves, assignee changes. Oldest first.
  -- ADR-4: reads the events log; the id cursor is the bigint identity
  -- (monotonic — created_at alone cannot order a same-second burst).
  v_card_id := (p_arg->>'card_id')::uuid;
  -- A missing/deleted row must say so, not read as a permission
  -- problem: a workspace-scoped token hit the scope gate with a
  -- NULL workspace and saw the permission error instead.
  if not exists (select 1 from public.cards c where c.id = v_card_id) then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_card_events', (select b.workspace_id from public.cards c join public.boards b on b.id = c.board_id where c.id = v_card_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  if v_cur is not null and public.mcp_cursor_int(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_int(v_cur);
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'kind', p.kind, 'detail', p.detail,
        'actor_id', p.actor_id,
        'actor_name', (select t.name from public.teams t where t.id = p.actor_id),
        'created_at', p.created_at, 'agent', p.agent
      ) order by p.id)
      from (
        select e.id, e.kind, e.detail, e.actor_id, e.created_at, e.agent
        from public.events e
        where e.card_id = v_card_id
          and (v_cur_key is null or e.id > v_cur_key::bigint)
        order by e.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      -- id leads: mcp_cursor_int parses the FIRST pipe part, and the
      -- id alone is the cursor (monotonic identity).
      select e.id::text || '|' || e.created_at::text
      from public.events e
      where e.card_id = v_card_id
        and (v_cur_key is null or e.id > v_cur_key::bigint)
      order by e.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_search(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_query text;
  v_type text;
  v_author uuid;
  v_team uuid;
  v_tag uuid;
  v_board_id uuid;
  v_from timestamptz;
  v_to timestamptz;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
  v_page jsonb;
  -- card-number lookup (card #237)
  v_n int;         -- the number the query names; null = a text query
  v_cur_rank int;  -- the cursor's rank block: 0 = exact number matches
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  -- Parse and normalize the filters.
  v_query := nullif(btrim(coalesce(p_arg->>'query', '')), '');
  -- A bare integer or #N is a card-number lookup (card #237): the number
  -- matches the cards carrying it — ranked first below — while the
  -- canonical digits remain the text pattern, so titles, bodies and
  -- board names containing them still match, and #004 and 4 search alike.
  -- Past the int4 column no card can carry the value, so it stays text.
  v_n := null;
  if v_query ~ '^#?[0-9]+$' then
    begin
      v_n := regexp_replace(v_query, '^#', '')::int;
    exception when numeric_value_out_of_range then
      v_n := null;
    end;
  end if;
  if v_n is not null then
    v_query := v_n::text;
  end if;
  v_query := case when v_query is null then null
                  else replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') end;
  v_type   := nullif(p_arg->>'type', '');
  if v_type is not null and v_type not in ('card', 'comment', 'message', 'board', 'all') then
    perform public.orb_raise('VALIDATION', 'type must be one of card, comment, message, board, all', jsonb_build_object('entity', 'board'));
  end if;
  v_author := nullif(p_arg->>'author_id', '')::uuid;
  v_team   := nullif(p_arg->>'team_id', '')::uuid;
  v_tag    := nullif(p_arg->>'tag_id', '')::uuid;
  v_board_id := nullif(p_arg->>'board_id', '')::uuid;
  begin
    v_from := nullif(p_arg->>'from', '')::timestamptz;
    v_to   := nullif(p_arg->>'to', '')::timestamptz;
  exception when others then
    perform public.orb_raise('VALIDATION', 'invalid from/to — use ISO 8601 dates');
  end;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  -- Number-query cursors carry the rank as a third segment: page 2 must
  -- neither drop text matches whose created_at sorts before the number
  -- block nor resurface number rows page 1 already returned, and a
  -- cursor without the block cannot say which side of the boundary it
  -- sits on — so it is rejected, not guessed. Text queries rank every
  -- row alike and keep the classic two-segment cursor (rank a constant
  -- 0).
  if v_cur is not null then
    begin
      v_cur_rank := nullif(split_part(v_cur, '|', 3), '')::int;
    exception when others then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end;
    if v_n is not null and coalesce(v_cur_rank, -1) not in (0, 1) then
      perform public.orb_raise('VALIDATION', 'malformed cursor');
    end if;
  end if;
  if v_n is null then
    v_cur_rank := 0;
  end if;
  select coalesce(jsonb_agg(to_jsonb(p)
             -- exact number matches first (card #237), then the rest newest
             order by (case when v_n is null or p.type = 'card' and p.number = v_n then 0 else 1 end),
                      p.created_at desc, p.id desc), '[]'::jsonb) into v_page
  from (
    select * from (
      -- cards
      select 'card' as type, c.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, null::text as body,
             c.created_by as author_id, c.priority, c.created_at
      from public.cards c
      where (v_type is null or v_type = 'all' or v_type = 'card')
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null
             or (v_n is not null and c.number = v_n)
             or c.title ilike '%' || v_query || '%'
             or c.description ilike '%' || v_query || '%')
        and (v_author is null or c.created_by = v_author)
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = public.account_of(c.created_by)))
        and (v_tag is null or exists (
               select 1 from public.card_tags ct where ct.card_id = c.id and ct.tag_id = v_tag))
        and (nullif(p_arg->>'priority', '') is null or c.priority = p_arg->>'priority')
        and (v_from is null or c.created_at >= v_from)
        and (v_to is null or c.created_at <= v_to)
      union all
      -- card comments
      select 'comment' as type, cm.id, c.board_id, c.number,
             (select b.name from public.boards b where b.id = c.board_id) as board_name,
             c.title as title, cm.body as body,
             public.person_of((select b.workspace_id from public.boards b where b.id = c.board_id), cm.user_id) as author_id, null::text as priority, cm.created_at
      from public.card_comments cm
      join public.cards c on c.id = cm.card_id
      where cm.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = c.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'comment')
        and (v_board_id is null or c.board_id = v_board_id)
        and (v_query is null or cm.body ilike '%' || v_query || '%')
        and (v_author is null or cm.user_id = public.account_of(v_author))
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = cm.user_id))
        and (v_from is null or cm.created_at >= v_from)
        and (v_to is null or cm.created_at <= v_to)
      union all
      -- board messages
      select 'message' as type, m.id, m.board_id, null::int as number,
             (select b.name from public.boards b where b.id = m.board_id) as board_name,
             null::text as title, m.body as body,
             public.person_of((select b.workspace_id from public.boards b where b.id = m.board_id), m.user_id) as author_id, null::text as priority, m.created_at
      from public.board_messages m
      where m.deleted_at is null
        and exists (select 1 from public.boards sb where sb.id = m.board_id and public.mcp_scope_ok(p_scope, sb.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', sb.workspace_id))
        and (v_type is null or v_type = 'all' or v_type = 'message')
        and (v_board_id is null or m.board_id = v_board_id)
        and (v_query is null or m.body ilike '%' || v_query || '%')
        and (v_author is null or m.user_id = public.account_of(v_author))
        and (v_team is null or exists (
               select 1 from public.team_members tm
               where tm.team_id = v_team and tm.user_id = m.user_id))
        and (v_from is null or m.created_at >= v_from)
        and (v_to is null or m.created_at <= v_to)
      union all
      -- boards by name
      select 'board' as type, b.id, b.id as board_id, null::int as number,
             b.name as board_name,
             null::text as title, null::text as body,
             public.person_of(b.workspace_id, b.owner_id) as author_id, null::text as priority, b.updated_at as created_at
      from public.boards b
      where (v_type is null or v_type = 'all' or v_type = 'board')
        and public.mcp_scope_ok(p_scope, b.workspace_id) and public.mcp_op_ok(p_ws_ops, 'search', b.workspace_id)
        and (v_board_id is null or b.id = v_board_id)
        and (v_query is null or b.name ilike '%' || v_query || '%')
        and (v_author is null or b.owner_id = public.account_of(v_author))
        and (v_from is null or b.updated_at >= v_from)
        and (v_to is null or b.updated_at <= v_to)
    ) u
    where (v_cur_key is null
           -- keyset across the rank boundary: rows in a later block, or
           -- rows in the cursor's block that sort after the cursor row
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) > v_cur_rank
           or (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end) = v_cur_rank
              and (u.created_at, u.id) <= (v_cur_key::timestamptz, v_cur_id))
    order by (case when v_n is null or u.type = 'card' and u.number = v_n then 0 else 1 end),
             u.created_at desc, u.id desc
    limit v_limit + 1
  ) p;
  -- One extra row was fetched: it only decides whether there is a
  -- next page (and seeds the cursor); it is not returned.
  if jsonb_array_length(v_page) > v_limit then
    return jsonb_build_object('ok', true, 'data', jsonb_build_object(
      'items', (select jsonb_agg(t.x order by t.i)
                from jsonb_array_elements(v_page) with ordinality as t(x, i)
                where t.i <= v_limit),
      'next_cursor', (v_page -> v_limit ->> 'created_at') || '|' || (v_page -> v_limit ->> 'id')
        -- number queries append the rank segment (see the cursor parse)
        || case when v_n is null then ''
                else '|' || (case when (v_page -> v_limit ->> 'type') = 'card'
                                       and coalesce((v_page -> v_limit ->> 'number')::int, -1) = v_n
                                  then '0' else '1' end)
                end
    ));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('items', v_page, 'next_cursor', null));

-- ── boards ──────────────────────────────────────────────────────────
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_check_mention_access(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_board_id uuid;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  v_board_id := (p_arg->>'board_id')::uuid;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'check_mention_access', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'blocked_users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', x::uuid,
        'name', (select pr.display_name from public.profiles pr where pr.id = x::uuid)
      ) order by x)
      from (
        select u as x from jsonb_array_elements_text(coalesce(p_arg->'user_ids', '[]'::jsonb)) as u
        union
        -- A mention names a person's team; grants still name the account.
        select t.account_id::text
        from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as j
        join public.teams t on t.id::text = lower(j)
        where t.kind = 'person' and t.account_id is not null
      ) as ids
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        -- The ladder inverted (ADR-0024): no membership, or a member
        -- with no override, no creator pointer, no owner/admin role and
        -- no team grant reaching them.
        and not exists (
          select 1 from public.workspace_members wm
          join public.boards b on b.id = v_board_id and b.workspace_id = wm.workspace_id
          where wm.user_id = x::uuid)
        and not exists (select 1 from public.board_access ba
                        where ba.board_id = v_board_id and ba.user_id = x::uuid)
        and (select b.owner_id from public.boards b where b.id = v_board_id) is distinct from x::uuid
        and not exists (
          select 1 from public.workspace_members wm
          join public.boards b on b.id = v_board_id and b.workspace_id = wm.workspace_id
          where wm.user_id = x::uuid and wm.role in ('owner', 'admin'))
        and not exists (
          select 1 from public.team_members tm
          join public.board_team_access bta on bta.team_id = tm.team_id
          where bta.board_id = v_board_id and tm.user_id = x::uuid)
    ), '[]'::jsonb),
    'blocked_teams', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team_id', x::uuid,
        'name', (select t.name from public.teams t where t.id = x::uuid)
      ) order by x)
      from jsonb_array_elements_text(coalesce(p_arg->'team_ids', '[]'::jsonb)) as x
      where x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and exists (select 1 from public.teams t where t.id = x::uuid and t.kind <> 'person' and t.deactivated_at is null)
        and not exists (select 1 from public.board_team_access bta
                        where bta.board_id = v_board_id and bta.team_id = x::uuid)
    ), '[]'::jsonb),
    'can_grant',
      public.user_is_workspace_admin_of_board(v_board_id)
      or coalesce((select b.access_delegation from public.boards b where b.id = v_board_id), false),
    'can_request', true
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_teams(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_teams', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'description', p.description,
        'members', coalesce((
          select jsonb_agg(jsonb_build_object(
            'user_id', tm.user_id,
            'display_name', (select pr.display_name from public.profiles pr where pr.id = tm.user_id),
            'role', tm.role
          ) order by tm.user_id)
          from public.team_members tm where tm.team_id = p.id
        ), '[]'::jsonb)
      ) order by p.created_at, p.id)
      from (
        select t.id, t.name, t.description, t.created_at
        from public.teams t
        where t.workspace_id = v_ws and t.kind = 'group' and t.deactivated_at is null
          and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
        order by t.created_at asc, t.id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select t.created_at::text || '|' || t.id::text
      from public.teams t
      where t.workspace_id = v_ws and t.kind = 'group' and t.deactivated_at is null
        and (v_cur_key is null or (t.created_at, t.id) >= (v_cur_key::timestamptz, v_cur_id))
      order by t.created_at asc, t.id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_workspace_members(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_workspace_members', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'person_id', public.person_of(v_ws, p.id), 'display_name', p.display_name, 'username', p.username,
          'email', p.email, 'avatar_url', p.avatar_url,
          'workspace_role', p.role, 'member_since', p.created_at
        )
        order by p.created_at, p.id
      )
      from (
        select pr.id, pr.display_name, pr.username, pr.email, pr.avatar_url,
               wm.role, wm.created_at
        from public.workspace_members wm
        join public.profiles pr on pr.id = wm.user_id
        where wm.workspace_id = v_ws
          and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
        order by wm.created_at asc, wm.user_id asc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select wm.created_at::text || '|' || wm.user_id::text
      from public.workspace_members wm
      where wm.workspace_id = v_ws
        and (v_cur_key is null or (wm.created_at, wm.user_id) >= (v_cur_key::timestamptz, v_cur_id))
      order by wm.created_at asc, wm.user_id asc
      offset v_limit limit 1
    )
  ));

end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_list_pending_invites(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_ws uuid;
  v_cur text;
  v_cur_id uuid;
  v_cur_key text;
  v_limit int;
begin
  -- The per-op contract (ADR-5): the function runs under the CALLER's
  -- RLS context — mcp_exec impersonates the PAT user before dispatch,
  -- PostgREST gives the web app its own JWT — and the acting user must
  -- be the JWT subject.
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- Page size clamp shared by every paginated op: default 50, 1..200.
  v_limit := least(greatest(coalesce((p_arg->>'limit')::int, 50), 1), 200);
  v_ws := (p_arg->>'workspace_id')::uuid;
  if not public.mcp_scope_ok(p_scope, v_ws)
       or not public.mcp_op_ok(p_ws_ops, 'list_pending_invites', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  -- Clear feedback beats a silently empty list: this is an
  -- owners/admins view.
  if public.user_workspace_role(v_ws) not in ('owner', 'admin') then
    perform public.orb_raise('FORBIDDEN', 'workspace owners/admins only', jsonb_build_object('entity', 'workspace'));
  end if;
  v_cur := nullif(p_arg->>'cursor', '');
  v_cur_id := public.mcp_cursor_id(v_cur);
  if v_cur is not null and v_cur_id is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  v_cur_key := public.mcp_cursor_key(v_cur);
  if v_cur is not null and public.mcp_cursor_tstz(v_cur) is null then
    perform public.orb_raise('VALIDATION', 'malformed cursor');
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id, 'email', p.email, 'role', p.role, 'status', p.status,
          'invited_by', p.invited_by,
          'invited_by_name', (select t.name from public.teams t where t.id = p.invited_by),
          'created_at', p.created_at,
          'expires_at', p.expires_at,
          'expired', p.expires_at < now()
        )
        order by p.created_at desc, p.id desc
      )
      from (
        select i.id, i.email, i.role, i.status, i.invited_by, i.created_at, i.expires_at
        from public.workspace_invites i
        where i.workspace_id = v_ws
          and (v_cur_key is null or (i.created_at, i.id) <= (v_cur_key::timestamptz, v_cur_id))
        order by i.created_at desc, i.id desc
        limit v_limit
      ) p
    ), '[]'::jsonb),
    'next_cursor', (
      select i.created_at::text || '|' || i.id::text
      from public.workspace_invites i
      where i.workspace_id = v_ws
        and (v_cur_key is null or (i.created_at, i.id) <= (v_cur_key::timestamptz, v_cur_id))
      order by i.created_at desc, i.id desc
      offset v_limit limit 1
    )
  ));

end;
$function$;
