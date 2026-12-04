-- 0107: idempotent card creation (card #144, ADR-0022 point 5).
--
-- The persisted outbox replays queued creates after a reload, a tab
-- crash mid-request, or an offline stretch — always under the same
-- client_op. The identity stamp (0012) was built for echo matching;
-- this makes it a true IDEMPOTENCY KEY server-side: a retried create
-- answers with the row that already exists instead of writing a second
-- one, so "applied exactly once" holds across any number of replays.
--
-- The partial unique index is the enforcement; the function's fast path
-- is the friendly read. mcp_create_card is recreated from its latest
-- definition (0101_card_write_path.sql) plus the idempotency additions.

-- ── 1. one row per client_op, without deleting anything ──────────────────
-- A retried create that landed twice left two cards with one stamp. Both
-- may have been edited or commented on since, so neither is removed: the
-- EARLIEST keeps the stamp and the later ones lose only the stamp, which
-- nothing needs once a write is long durable.
update public.cards c
set client_op = null
where c.client_op is not null
  and exists (
    select 1
    from public.cards d
    where d.client_op = c.client_op
      and (d.created_at, d.id) < (c.created_at, c.id)
  );

-- ── 2. the partial unique index (ADR-0022 point 5) ───────────────────────
-- client_op is a client-minted UUID: globally unique BY CONSTRUCTION, so
-- the single column is the whole key. Partial because most rows
-- (agent creates, legacy rows) have no stamp.
create unique index if not exists cards_client_op_key
  on public.cards (client_op)
  where client_op is not null;

-- ── 3. mcp_create_card: latest definition 0101_card_write_path.sql ───────
-- + the idempotency fast path (return the existing row, no second write,
--   no second 'created' event) and the ON CONFLICT fallback that makes a
--   concurrent double-send land one row too.
create or replace function public.mcp_create_card(
  p_user_id uuid,
  p_arg jsonb default '{}'::jsonb,
  p_scope uuid[] default null::uuid[],
  p_ws_ops jsonb default null
) returns jsonb
language plpgsql
set search_path to 'public'
as $$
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
      and c.created_by = p_user_id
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
      and c.created_by = p_user_id
    limit 1;
    if v_new_id is null then
      perform public.orb_raise('CONFLICT', 'that client_op is already in use');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'data', jsonb_build_object('card_id', v_new_id));

end;
$$;

-- Grants: the signature is unchanged (0101 set these), restated so the
-- web path's legality never depends on an older migration.
revoke execute on function public.mcp_create_card(uuid, jsonb, uuid[], jsonb) from public, anon;
grant  execute on function public.mcp_create_card(uuid, jsonb, uuid[], jsonb) to authenticated, service_role;
