-- 19: idempotent card creation (card #144, ADR-0022 point 5).
--
-- The persisted outbox replays a queued create under the same
-- client_op after a reload, a tab crash mid-request, or an offline
-- stretch. This suite pins the contract that makes the replay safe:
-- a repeated client_op answers with the EXISTING row (no second card,
-- no second 'created' event), a foreign user's client_op is not
-- claimable, and the partial unique index holds at the row level.
-- Rolls back.

begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

-- The session's base role, restored after every impersonated call.
create temp table base on commit drop as select current_user as role_name;

-- The WEB app's write (PostgREST: role authenticated under the caller's
-- JWT), driven exactly like 15_card_write_path.test.sql drives it.
create function pg_temp.web(p_user uuid, p_op text, p_arg jsonb) returns jsonb
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  r jsonb;
begin
  perform set_config('orbit.agent', '', true);
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute format('select public.%I(%L, %L)', p_op, p_user, p_arg::text) into r;
  exception when others then
    perform set_config('role', v_role, true);
    raise;
  end;
  perform set_config('role', v_role, true);
  return r;
end $$;

-- Run one SQL statement AS a user (their JWT, role authenticated) and
-- report the outcome: 'ok' or the SQLSTATE that stopped it. RLS and
-- every constraint apply exactly as they do in the app.
create function pg_temp.as_user(p_user uuid, p_sql text) returns text
language plpgsql as $$
declare
  v_role text := (select role_name from base);
  v_state text;
begin
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    v_state := 'ok';
  exception when others then
    v_state := sqlstate;
  end;
  perform set_config('role', v_role, true);
  return v_state;
end $$;

-- ── fixtures (supabase/seed.sql) ─────────────────────────────────────────
-- owner:  5eed0000-0000-4000-8000-000000000001 (ws A owner, board 1 owner)
-- member: 5eed0000-0000-4000-8000-000000000003 (edit on board 1)
-- backlog: 5eed0000-0000-4000-8004-000000000011 (board 1, list 1)
-- todo:    5eed0000-0000-4000-8004-000000000012 (board 1, list 2)

-- The retried create: the same client_op, twice, the way an offline
-- queue replays it (first call lands, the ACK is lost, the drain
-- re-sends).
create temp table replay on commit drop as
select
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
               jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                  'title', 'Queued offline',
                                  'client_op', '5eed1440-0000-4000-8000-0000000000a1'::uuid))
     -> 'data' ->> 'card_id')::uuid as first_id,
  (pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
               jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                  'title', 'Queued offline',
                                  'client_op', '5eed1440-0000-4000-8000-0000000000a1'::uuid))
     -> 'data' ->> 'card_id')::uuid as second_id;

select ok((select first_id from replay) is not null, 'the first create lands');
select is((select second_id from replay), (select first_id from replay),
          'the retried create answers with the EXISTING card id');
select is((select count(*)::int from public.cards
            where client_op = '5eed1440-0000-4000-8000-0000000000a1'::uuid),
          1, 'applied exactly once: one durable row per client_op');
select is((select count(*)::int from public.events
            where card_id = (select first_id from replay) and kind = 'created'),
          1, 'no duplicate created event on the replay');

-- The stamp is not claimable across users: another editor sending the
-- same client_op is a hostile or buggy client — the created_by arm
-- refuses the fast path and the unique index refuses the insert.
select is(pg_temp.as_user('5eed0000-0000-4000-8000-000000000003'::uuid, $sql$
          insert into public.cards (board_id, list_id, title, position, created_by, client_op)
          values ((select board_id from public.lists where id = '5eed0000-0000-4000-8004-000000000011'),
                  '5eed0000-0000-4000-8004-000000000011', 'Not mine', 1,
                  '5eed0000-0000-4000-8000-000000000003',
                  '5eed1440-0000-4000-8000-0000000000a1')
        $sql$),
          '23505',
          'a foreign client_op cannot double-apply (the unique index holds)');

-- The index is unique and partial, as ADR-0022 specifies.
select is((select count(*)::int from pg_indexes
            where schemaname = 'public' and tablename = 'cards'
              and indexname = 'cards_client_op_key'
              and indexdef like '%UNIQUE%' and indexdef like '%WHERE%'),
          1, 'the partial unique index on client_op exists');

-- A create without client_op still lands (agent path; web quick-add
-- always stamps, but the column stays optional).
select is(pg_temp.as_user('5eed0000-0000-4000-8000-000000000001'::uuid, $sql$
          insert into public.cards (board_id, list_id, title, position, created_by)
          values ((select board_id from public.lists where id = '5eed0000-0000-4000-8004-000000000012'),
                  '5eed0000-0000-4000-8004-000000000012', 'No stamp', 1,
                  '5eed0000-0000-4000-8000-000000000001')
        $sql$),
          'ok', 'an unstamped create is unaffected');

-- Another user re-using the stamp through the op is refused: the card id
-- it belongs to is never handed back to them.
select throws_ok($sql$
          select pg_temp.web('5eed0000-0000-4000-8000-000000000003'::uuid, 'mcp_create_card',
                 jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                    'title', 'Not mine',
                                    'client_op', '5eed1440-0000-4000-8000-0000000000a1'::uuid))
        $sql$,
        'P0001', null,
        'a foreign client_op is refused by the op, not answered with the card');

-- A replay that arrives after a teammate moved the card still answers it.
update public.cards set list_id = '5eed0000-0000-4000-8004-000000000012'
where client_op = '5eed1440-0000-4000-8000-0000000000a1';
select is((pg_temp.web('5eed0000-0000-4000-8000-000000000001'::uuid, 'mcp_create_card',
             jsonb_build_object('list_id', '5eed0000-0000-4000-8004-000000000011'::uuid,
                                'title', 'Queued offline',
                                'client_op', '5eed1440-0000-4000-8000-0000000000a1'::uuid))
           -> 'data' ->> 'card_id')::uuid,
          (select first_id from replay),
          'a replay after the card moved still answers with it');

select finish();
rollback;
