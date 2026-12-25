-- A person reads the board without opening a card, and what agents write for
-- the next run stays out of the discussion.
--
-- 1. cards.status_line and cards.needs_you: where a card stands, in one line,
--    and whether it waits for a person. On the card row, so they reach the
--    board, its live updates and the offline copy the way a title does.
-- 2. agent_notes: one document per card and per board. Not a message: it is
--    not counted, not in the activity and tells nobody.

-- ── status line and "needs you" ─────────────────────────────────────────

alter table public.cards
  add column status_line text not null default '',
  add column needs_you boolean not null default false,
  add constraint cards_status_line_check check (length(status_line) <= 140 and status_line !~ '[\r\n]');

-- A person who moves the card has seen it, and a finished card waits for
-- nobody. An agent's own move says nothing about its human.
create function public.clear_needs_you_on_move()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.resolved_at is not null
     or (new.list_id is distinct from old.list_id
         and coalesce(current_setting('orbit.agent', true), '') <> 'true') then
    new.needs_you := false;
  end if;
  return new;
end;
$$;
create trigger cards_clear_needs_you before update of list_id, resolved_at on public.cards
  for each row when (old.needs_you) execute function public.clear_needs_you_on_move();

-- A person who comments has answered. Someone with view access may comment
-- but not write the card, so this runs with the table's own rights.
create function public.clear_needs_you_on_reply()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.cards set needs_you = false where id = new.card_id and needs_you;
  return null;
end;
$$;
create trigger messages_clear_needs_you after insert on public.messages
  for each row when (new.card_id is not null and not new.agent) execute function public.clear_needs_you_on_reply();
revoke all on function public.clear_needs_you_on_move() from public, anon, authenticated;
revoke all on function public.clear_needs_you_on_reply() from public, anon, authenticated;

create function public.mcp_set_card_status(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_id   uuid := (p_arg->>'card_id')::uuid;
  v_ws   uuid;
  v_card public.cards;
  v_line text;
  v_need boolean;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into v_card from public.cards c where c.id = v_id;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, 'update_card', v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if public.user_board_access(v_card.board_id) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
  end if;
  if not p_arg ? 'line' and not p_arg ? 'needs_you' then
    perform public.orb_raise('VALIDATION', 'pass line, needs_you or both', jsonb_build_object('entity', 'card'));
  end if;
  -- One line of plain text: any run of white space is a space.
  v_line := case when p_arg ? 'line' then btrim(regexp_replace(coalesce(p_arg->>'line', ''), '\s+', ' ', 'g'))
                 else v_card.status_line end;
  v_need := coalesce((p_arg->>'needs_you')::boolean, v_card.needs_you);
  if length(v_line) > 140 then
    perform public.orb_raise('VALIDATION', 'the status line holds at most 140 characters', jsonb_build_object('entity', 'card'));
  end if;
  if v_need and v_card.resolved_at is not null then
    perform public.orb_raise('PRECONDITION', 'this card is resolved — unresolve it first', jsonb_build_object('entity', 'card'));
  end if;
  if (v_line, v_need) is distinct from (v_card.status_line, v_card.needs_you) then
    update public.cards set status_line = v_line, needs_you = v_need where id = v_id;
    if not found then
      perform public.orb_raise(public.mcp_write_code(v_card.board_id), public.mcp_write_error(v_card.board_id, 'Card'), jsonb_build_object('entity', 'card'));
    end if;
    perform public.log_event(p_user_id, 'status_set', 'card', v_id, v_card.board_id, v_id,
                             jsonb_build_object('line', v_line, 'needs_you', v_need));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(
    'card_id', v_id, 'status_line', v_line, 'needs_you', v_need));
end;
$function$;
revoke all on function public.mcp_set_card_status(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_set_card_status(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- ── agent notes ─────────────────────────────────────────────────────────

create table public.agent_notes (
  -- The card, or the board for the board's own notes.
  subject_id uuid primary key,
  board_id   uuid not null references public.boards (id) on delete cascade,
  card_id    uuid references public.cards (id) on delete cascade,
  text       text not null check (length(text) <= 20000),
  version    int not null default 1,
  updated_at timestamptz not null default now(),
  -- The person, or whose agent it was.
  updated_by uuid references public.teams (id) on delete set null,
  connection_name text,
  check (subject_id = coalesce(card_id, board_id))
);
create index agent_notes_board_idx on public.agent_notes (board_id);
create index agent_notes_card_idx on public.agent_notes (card_id);
create index agent_notes_updated_by_idx on public.agent_notes (updated_by);
alter table public.agent_notes enable row level security;
create policy agent_notes_select on public.agent_notes for select to authenticated
  using (public.user_board_access(board_id) is not null);
create policy agent_notes_insert on public.agent_notes for insert to authenticated
  with check (public.user_board_access(board_id) = 'edit'
    and (card_id is null or exists (select 1 from public.cards c where c.id = card_id and c.board_id = agent_notes.board_id)));
create policy agent_notes_update on public.agent_notes for update to authenticated
  using (public.user_board_access(board_id) = 'edit')
  with check (public.user_board_access(board_id) = 'edit'
    and (card_id is null or exists (select 1 from public.cards c where c.id = card_id and c.board_id = agent_notes.board_id)));
revoke all on public.agent_notes from anon, authenticated;
grant select, insert, update on public.agent_notes to authenticated;
grant all on public.agent_notes to service_role;

-- The card or board that notes are about, after every check a caller needs.
create function public.notes_subject(p_arg jsonb, p_scope uuid[], p_ws_ops jsonb, p_op text)
returns table (subject_id uuid, board_id uuid, card_id uuid, workspace_id uuid)
language plpgsql
stable
set search_path = public
as $$
declare
  v_card  uuid := nullif(p_arg->>'card_id', '')::uuid;
  v_board uuid := nullif(p_arg->>'board_id', '')::uuid;
  v_ws    uuid;
begin
  if (v_card is null) = (v_board is null) then
    perform public.orb_raise('VALIDATION', 'pass card_id or board_id, one of the two', jsonb_build_object('entity', 'card'));
  end if;
  if v_card is not null then
    select c.board_id into v_board from public.cards c where c.id = v_card;
    if v_board is null then
      perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
    end if;
  end if;
  select b.workspace_id into v_ws from public.boards b where b.id = v_board;
  if v_ws is null then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, v_ws) or not public.mcp_op_ok(p_ws_ops, p_op, v_ws) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  if p_op <> 'get_cards' and public.user_board_access(v_board) is distinct from 'edit' then
    perform public.orb_raise('READ_ONLY', public.mcp_write_error(v_board, 'Notes'), jsonb_build_object('entity', 'board'));
  end if;
  return query select coalesce(v_card, v_board), v_board, v_card, v_ws;
end;
$$;
revoke all on function public.notes_subject(jsonb, uuid[], jsonb, text) from public, anon;
grant execute on function public.notes_subject(jsonb, uuid[], jsonb, text) to authenticated, service_role;

create function public.mcp_get_notes(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  s   record;
  v_n public.agent_notes;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into s from public.notes_subject(p_arg, p_scope, p_ws_ops, 'get_cards');
  select * into v_n from public.agent_notes n where n.subject_id = s.subject_id;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(case when s.card_id is null then 'board_id' else 'card_id' end, s.subject_id) || jsonb_build_object(
    'text', coalesce(v_n.text, ''), 'version', coalesce(v_n.version, 0),
    'updated_at', v_n.updated_at, 'connection_name', v_n.connection_name,
    'author_name', (select t.name from public.teams t where t.id = v_n.updated_by)));
end;
$function$;
revoke all on function public.mcp_get_notes(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_get_notes(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- No event for a note: notes stay out of the activity on purpose.
create function public.mcp_set_notes(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  s         record;
  v_text    text := coalesce(p_arg->>'text', '');
  v_expect  int := (p_arg->>'expected_version')::int;
  v_version int;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into s from public.notes_subject(p_arg, p_scope, p_ws_ops, 'update_card');
  if v_expect is null or v_expect < 0 then
    perform public.orb_raise('VALIDATION', 'expected_version is the version get_notes gave you, 0 when there were none', jsonb_build_object('entity', 'card'));
  end if;
  if length(v_text) > 20000 then
    perform public.orb_raise('VALIDATION', 'notes hold at most 20000 characters', jsonb_build_object('entity', 'card'));
  end if;
  -- One statement compares and writes, so of two writers one is refused.
  if v_expect = 0 then
    insert into public.agent_notes (subject_id, board_id, card_id, text, updated_by, connection_name)
    values (s.subject_id, s.board_id, s.card_id, v_text, public.person_of(s.workspace_id, p_user_id),
            nullif(current_setting('orbit.connection', true), ''))
    on conflict (subject_id) do nothing
    returning version into v_version;
  else
    update public.agent_notes n
    set text = v_text, version = n.version + 1, updated_at = now(),
        updated_by = public.person_of(s.workspace_id, p_user_id),
        connection_name = nullif(current_setting('orbit.connection', true), '')
    where n.subject_id = s.subject_id and n.version = v_expect
    returning n.version into v_version;
  end if;
  if v_version is null then
    perform public.orb_raise('CONFLICT',
      'the notes changed since you read them (now version '
      || coalesce((select n.version from public.agent_notes n where n.subject_id = s.subject_id), 0)
      || '): read them again, then write',
      jsonb_build_object('entity', 'card', 'field', 'notes'));
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(case when s.card_id is null then 'board_id' else 'card_id' end, s.subject_id) || jsonb_build_object('version', v_version));
end;
$function$;
revoke all on function public.mcp_set_notes(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_set_notes(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

create function public.mcp_append_note(p_user_id uuid, p_arg jsonb default '{}'::jsonb, p_scope uuid[] default null::uuid[], p_ws_ops jsonb default null::jsonb)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  s         record;
  v_line    text := btrim(coalesce(p_arg->>'text', ''), E' \t\r\n');
  v_version int;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  select * into s from public.notes_subject(p_arg, p_scope, p_ws_ops, 'update_card');
  if v_line = '' then
    perform public.orb_raise('VALIDATION', 'the note is empty', jsonb_build_object('entity', 'card'));
  end if;
  v_line := '- ' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC: ' || v_line;
  if length(v_line) + 1 + coalesce((select length(n.text) from public.agent_notes n where n.subject_id = s.subject_id), 0) > 20000 then
    perform public.orb_raise('VALIDATION', 'notes hold at most 20000 characters: shorten them with set_notes first', jsonb_build_object('entity', 'card'));
  end if;
  insert into public.agent_notes as n (subject_id, board_id, card_id, text, updated_by, connection_name)
  values (s.subject_id, s.board_id, s.card_id, v_line, public.person_of(s.workspace_id, p_user_id),
          nullif(current_setting('orbit.connection', true), ''))
  on conflict (subject_id) do update
  set text = case when n.text = '' then excluded.text else rtrim(n.text, E'\n') || E'\n' || excluded.text end,
      version = n.version + 1, updated_at = now(),
      updated_by = excluded.updated_by, connection_name = excluded.connection_name
  returning n.version into v_version;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object(case when s.card_id is null then 'board_id' else 'card_id' end, s.subject_id) || jsonb_build_object('version', v_version));
end;
$function$;
revoke all on function public.mcp_append_note(uuid, jsonb, uuid[], jsonb) from public, anon;
grant execute on function public.mcp_append_note(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;

-- ── the reads and the dispatcher, with the new parts ────────────────────

CREATE OR REPLACE FUNCTION public.mcp_card_brief(p_card_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', c.id,
    'number', c.number,
    'title', c.title,
    'list_id', c.list_id,
    'list', (select l.name from public.lists l where l.id = c.list_id),
    'position', c.position,
    'priority', c.priority,
    'assignees', coalesce((
      select jsonb_agg(t.name order by t.name)
      from public.card_assignees ca join public.teams t on t.id = ca.team_id
      where ca.card_id = c.id), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(t.name order by t.name)
      from public.card_tags ct join public.tags t on t.id = ct.tag_id
      where ct.card_id = c.id), '[]'::jsonb),
    'comments', (select count(*) from public.messages m
                 where m.card_id = c.id and m.deleted_at is null),
    'links', public.card_links_out(c.links),
    'claim', public.live_claim(c.claim),
    'status_line', nullif(c.status_line, ''),
    'needs_you', case when c.needs_you then true end,
    'resolved_at', c.resolved_at,
    'updated_at', public.mcp_card_updated_at(c.id),
    'last_comment_at', last.created_at,
    'last_comment', last.line)
  from public.cards c
  left join lateral (
    -- Its first line, cut: enough to see what happened, not to act on.
    select m.created_at, left(split_part(btrim(m.body, E' \t\r\n'), E'\n', 1), 200) as line
    from public.messages m
    where m.card_id = c.id and m.deleted_at is null
    order by m.seq desc
    limit 1
  ) last on true
  where c.id = p_card_id
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_card(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_card  public.cards;
  v_board public.boards;
begin
  if not public.mcp_caller_ok(p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  if p_arg ? 'card_id' then
    select * into v_card from public.cards c where c.id = (p_arg->>'card_id')::uuid;
  elsif p_arg ? 'board_id' and p_arg ? 'number' then
    select * into v_card from public.cards c
    where c.board_id = (p_arg->>'board_id')::uuid and c.number = (p_arg->>'number')::int;
  else
    perform public.orb_raise('VALIDATION', 'pass card_id, or board_id and number', jsonb_build_object('entity', 'card'));
  end if;
  if v_card.id is null then
    perform public.orb_raise('NOT_FOUND', 'card not found or no access', jsonb_build_object('entity', 'card'));
  end if;
  select * into v_board from public.boards b where b.id = v_card.board_id;
  if not public.mcp_scope_ok(p_scope, v_board.workspace_id)
     or not public.mcp_op_ok(p_ws_ops, 'get_cards', v_board.workspace_id) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object('ok', true, 'data', public.mcp_card_brief(v_card.id) || jsonb_build_object(
    'description', nullif(v_card.description, ''),
    'board_id', v_board.id,
    'board_name', v_board.name,
    -- Read them with get_notes; none means there are none.
    'notes_version', (select n.version from public.agent_notes n where n.subject_id = v_card.id),
    'your_access', public.user_board_access(v_board.id),
    'assignees', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
      from public.card_assignees ca join public.teams t on t.id = ca.team_id
      where ca.card_id = v_card.id), '[]'::jsonb),
    'tags', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name)
      from public.card_tags ct join public.tags t on t.id = ct.tag_id
      where ct.card_id = v_card.id), '[]'::jsonb),
    'created_by_name', (select t.name from public.teams t where t.id = v_card.created_by),
    'created_at', v_card.created_at,
    'resolved_by_name', (select t.name from public.teams t where t.id = v_card.resolved_by)));
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_get_board(p_user_id uuid, p_arg jsonb DEFAULT '{}'::jsonb, p_scope uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb)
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
  if not exists (select 1 from public.boards b where b.id = v_board_id) then
    perform public.orb_raise('NOT_FOUND', 'board not found or no access', jsonb_build_object('entity', 'board'));
  end if;
  if not public.mcp_scope_ok(p_scope, (select b.workspace_id from public.boards b where b.id = v_board_id))
       or not public.mcp_op_ok(p_ws_ops, 'get_board', (select b.workspace_id from public.boards b where b.id = v_board_id)) then
    perform public.orb_raise('OUT_OF_SCOPE', 'this connection does not have that permission in this workspace', jsonb_build_object('entity', 'connection'));
  end if;
  return jsonb_build_object(
    'ok', true,
    'data', jsonb_build_object(
      'board', (select jsonb_build_object(
          'id', b.id, 'name', b.name, 'description', nullif(b.description, ''),
          'workspace_id', b.workspace_id, 'notes_version', (select n.version from public.agent_notes n where n.subject_id = b.id),
      'your_access', public.user_board_access(v_board_id),
          'access_delegation', b.access_delegation, 'retired_at', b.retired_at,
          'your_chat_level', coalesce(public.get_chat_level('board', b.id), 'mentions_team'))
        from public.boards b where b.id = v_board_id),
      'lists', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', l.id, 'name', l.name, 'description', nullif(l.description, ''),
          'open_cards', (select count(*) from public.cards c
                         where c.list_id = l.id and c.resolved_at is null),
          'column', a.column_number, 'resolves_cards', l.resolves_cards
        ) order by a.place)
        from public.board_layout(v_board_id) a join public.lists l on l.id = a.list_id
      ), '[]'::jsonb)
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.mcp_exec(p_user_id uuid, p_op text, p_arg jsonb DEFAULT '{}'::jsonb, p_workspace_ids uuid[] DEFAULT NULL::uuid[], p_ws_ops jsonb DEFAULT NULL::jsonb, p_token_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  -- The thin dispatcher (ADR-5): every op is a one-line dispatch to its
  -- per-op function — this head only prepares the shared session context.
  v_scope uuid[];
begin
  -- Agent provenance: every insert this function makes is agent-made.
  -- The BEFORE INSERT triggers on events / board_messages /
  -- card_comments / notifications read this transaction-local flag and
  -- stamp NEW.agent — future insert sites are marked automatically.
  perform set_config('orbit.agent', 'true', true);
  -- And which connection made them, read here: past the role switch below the
  -- tokens are out of reach.
  perform set_config('orbit.connection',
    coalesce((select t.name from public.api_tokens t where t.id = p_token_id), ''), true);
  if p_user_id is null or not exists (select 1 from public.accounts where id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'unknown user', jsonb_build_object('entity', 'user'));
  end if;
  -- A pending account is on its way out (0145): no agent acts for it.
  if exists (select 1 from public.account_deletions d where d.account_id = p_user_id) then
    perform public.orb_raise('FORBIDDEN', 'this account is scheduled for deletion',
                             jsonb_build_object('entity', 'user'));
  end if;

  -- Become the PAT's user: everything below obeys RLS as the web UI does.
  perform set_config('role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated')::text,
    true
  );

  -- The connection's workspace boundary (0089, fail-closed):
  --   NULL       unrestricted: legacy tokens with no workspace_scope;
  --   {a, b}     only those workspaces;
  --   {}         NO workspace: a per-workspace token with only the
  --              account ("*") bucket.
  -- A legacy token (p_ws_ops null) that arrives with an empty array is
  -- read as NULL, so an edge function deployed before 0089 (which sent
  -- [] for "unrestricted") keeps working during the rollout window.
  v_scope := case
    when p_ws_ops is null and coalesce(cardinality(p_workspace_ids), 0) = 0 then null
    else coalesce(p_workspace_ids, '{}'::uuid[])
  end;

  case p_op
    -- ── reads ────────────────────────────────────────────────────────────
    when 'list_boards' then
      return public.mcp_list_boards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_board' then
      return public.mcp_get_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- Legacy shape kept so existing agent flows don't break silently:
    -- board + lists + cards + ALL messages in one payload. Unbounded —
    -- prefer get_board + get_cards + list_board_messages.
    when 'get_board_full' then
      return public.mcp_get_board_full(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_cards' then
      return public.mcp_get_cards(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card' then
      return public.mcp_get_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_board_messages' then
      return public.mcp_list_board_messages(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_card_events' then
      return public.mcp_get_card_events(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_comments' then
      return public.mcp_list_comments(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_me' then
      return public.mcp_get_me(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_user' then
      return public.mcp_get_user(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_workspace_members' then
      return public.mcp_list_workspace_members(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_pending_invites' then
      return public.mcp_list_pending_invites(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_me' then
      return public.mcp_update_me(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── workspaces ──────────────────────────────────────────────────────
    when 'list_workspaces' then
      return public.mcp_list_workspaces(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_teams' then
      return public.mcp_list_teams(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'list_notifications' then
      return public.mcp_list_notifications(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_read' then
      return public.mcp_mark_notification_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_notification_unread' then
      return public.mcp_mark_notification_unread(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'mark_all_notifications_read' then
      return public.mcp_mark_all_notifications_read(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'search' then
      return public.mcp_search(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_board' then
      return public.mcp_create_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_board' then
      return public.mcp_rename_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board' then
      return public.mcp_delete_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revive_board' then
      return public.mcp_revive_board(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_board' then
      return public.mcp_update_board(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── lists ───────────────────────────────────────────────────────────
    when 'create_list' then
      return public.mcp_create_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_list' then
      return public.mcp_rename_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_list' then
      return public.mcp_delete_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_list' then
      return public.mcp_update_list(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── cards ───────────────────────────────────────────────────────────
    when 'create_card' then
      return public.mcp_create_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_card' then
      return public.mcp_update_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_card' then
      return public.mcp_move_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_card' then
      return public.mcp_delete_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_card' then
      return public.mcp_claim_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'claim_next_card' then
      return public.mcp_claim_next_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'release_card' then
      return public.mcp_release_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_card_link' then
      return public.mcp_add_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_card_link' then
      return public.mcp_remove_card_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'find_cards_by_link' then
      return public.mcp_find_cards_by_link(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'move_list' then
      return public.mcp_move_list(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_card_status' then
      return public.mcp_set_card_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'get_notes' then
      return public.mcp_get_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_notes' then
      return public.mcp_set_notes(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'append_note' then
      return public.mcp_append_note(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_card' then
      return public.mcp_resolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'unresolve_card' then
      return public.mcp_unresolve_card(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── comments + board chat ────────────────────────────────────────────
    when 'add_comment' then
      return public.mcp_add_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_comment' then
      return public.mcp_edit_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_comment' then
      return public.mcp_delete_comment(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'post_board_message' then
      return public.mcp_post_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'edit_board_message' then
      return public.mcp_edit_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_board_message' then
      return public.mcp_delete_board_message(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_workspace' then
      return public.mcp_create_workspace(p_user_id, p_arg, v_scope, p_ws_ops, p_token_id);

    when 'invite_member' then
      return public.mcp_invite_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_team' then
      return public.mcp_create_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_team' then
      return public.mcp_update_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'add_team_member' then
      return public.mcp_add_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'remove_team_member' then
      return public.mcp_remove_team_member(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── tags ─────────────────────────────────────────────────────────────
    when 'list_tags' then
      return public.mcp_list_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'create_tag' then
      return public.mcp_create_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'rename_tag' then
      return public.mcp_rename_tag(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'merge_tags' then
      return public.mcp_merge_tags(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── mention access flow ─────────────────────────────────────────────
    when 'check_mention_access' then
      return public.mcp_check_mention_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'grant_board_access' then
      return public.mcp_grant_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'request_board_access' then
      return public.mcp_request_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'resolve_access_request' then
      return public.mcp_resolve_access_request(p_user_id, p_arg, v_scope, p_ws_ops);

    -- ── status ───────────────────────────────────────────────────────────
    when 'set_status' then
      return public.mcp_set_status(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'change_board_access' then
      return public.mcp_change_board_access(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_chat_level' then
      return public.mcp_set_chat_level(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_workspace' then
      return public.mcp_update_workspace(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'update_member_role' then
      return public.mcp_update_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'revoke_invite' then
      return public.mcp_revoke_invite(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_team' then
      return public.mcp_delete_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'reinstate_team' then
      return public.mcp_reinstate_team(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_team_member_role' then
      return public.mcp_set_team_member_role(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'set_work_hours' then
      return public.mcp_set_work_hours(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'save_status_preset' then
      return public.mcp_save_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    when 'delete_status_preset' then
      return public.mcp_delete_status_preset(p_user_id, p_arg, v_scope, p_ws_ops);

    else
      perform public.orb_raise('VALIDATION', 'unknown op', jsonb_build_object('op', p_op));
  end case;
end;
$function$;
