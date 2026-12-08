-- Per-op workspace isolation through mcp_exec, called the way the edge
-- function calls it (service_role, p_workspace_ids = the token's scope,
-- p_ws_ops = its workspace_ops). Mia is a member of BOTH workspaces with
-- edit on Beta board, so RLS alone would let her see B: only the
-- connection scope stands in the way. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(54);

-- A notification with the event it points at, named as the assertions
-- below read it.
create temp view notices with (security_invoker = true) as
select n.id, n.account_id as user_id, n.seen_at, n.created_at, n.event_id,
       e.kind, e.board_id, e.card_id, e.agent,
       e.detail->>'body' as body, e.detail->>'href' as href,
       a.account_id as actor_id,
       case when s.kind = 'person' then s.account_id end as subject_id,
       case when s.kind <> 'person' then s.id end as subject_team_id
  from public.notifications n
  join public.events e on e.id = n.event_id
  left join public.teams a on a.id = e.actor_id
  left join public.teams s on s.id = e.subject;
grant select on notices to authenticated, service_role, anon;


-- Tokens from supabase/seed.sql, resolved the way the edge function's
-- scopeOf() does since 0089: workspace_ops keys minus '*' (always a list,
-- possibly empty), else the legacy workspace_scope or NULL (unrestricted).
create temp table tok on commit drop as
  select case t.id
           when '5eed0000-0000-4000-8007-000000000001' then 'legacy'
           when '5eed0000-0000-4000-8007-000000000002' then 'ws_a'
           when '5eed0000-0000-4000-8007-000000000003' then 'account'
         end as k,
         t.user_id,
         case when t.workspace_ops is not null
              then array(select key::uuid from jsonb_object_keys(t.workspace_ops) key where key <> '*')
              else nullif(t.workspace_scope, '{}'::uuid[]) end as scope,
         t.workspace_ops as ws_ops
  from public.api_tokens t
  where t.id::text like '5eed0000-0000-4000-8007-%';
grant select on tok to service_role, authenticated;

-- mcp_exec as the edge function calls it. It flips the transaction to
-- the PAT user's role, so restore service_role on every call.
create function pg_temp.mcp(p_tok text, p_op text, p_arg jsonb default '{}') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(t.user_id, p_op, p_arg, t.scope, t.ws_ops) into r from tok t where t.k = p_tok;
  set local role service_role;
  return r;
end $$;
grant execute on function pg_temp.mcp(text, text, jsonb) to service_role, authenticated;

create function pg_temp.board_ids(p jsonb) returns uuid[] language sql as $$
  select coalesce(array_agg(distinct (i->>'board_id')::uuid), '{}') from jsonb_array_elements(p->'data'->'items') i
$$;

select is((select count(*)::int from tok), 3, 'the seed has the three MCP tokens');
select is((select scope from tok where k = 'ws_a'), array['5eed0000-0000-4000-8001-00000000000a'::uuid],
          'the workspace-A token resolves to scope {A}');

-- ── positive control: the legacy token sees B ───────────────────────────
select ok('5eed0000-0000-4000-8001-00000000000b' = any(
            array(select (i->>'workspace_id')::uuid from jsonb_array_elements(pg_temp.mcp('legacy', 'list_boards')->'data'->'items') i)),
          'legacy (unscoped): list_boards includes workspace B (RLS alone allows it)');

-- ── list_boards ─────────────────────────────────────────────────────────
select is(array(select distinct (i->>'workspace_id')::uuid from jsonb_array_elements(pg_temp.mcp('ws_a', 'list_boards')->'data'->'items') i),
          array['5eed0000-0000-4000-8001-00000000000a'::uuid], 'A-scoped: list_boards returns only workspace A');
select is(jsonb_array_length(pg_temp.mcp('ws_a', 'list_boards')->'data'->'items'), 4, 'A-scoped: all four A boards');

-- ── get_board ───────────────────────────────────────────────────────────
select throws_ok($$select pg_temp.mcp('ws_a', 'get_board', '{"board_id":"5eed0000-0000-4000-8003-00000000000b"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'A-scoped: get_board on B refused');
select is(pg_temp.mcp('ws_a', 'get_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001"}')->'data'->'board'->>'name',
          'Roadmap', 'A-scoped: get_board on A works');

-- ── get_cards ───────────────────────────────────────────────────────────
select throws_ok($$select pg_temp.mcp('ws_a', 'get_cards', '{"list_id":"5eed0000-0000-4000-8004-0000000000b1"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'A-scoped: get_cards on a B list refused');
select cmp_ok(jsonb_array_length(pg_temp.mcp('ws_a', 'get_cards', '{"list_id":"5eed0000-0000-4000-8004-000000000011"}')->'data'->'items'),
              '>', 0, 'A-scoped: get_cards on an A list works');

-- ── search ──────────────────────────────────────────────────────────────
select ok('5eed0000-0000-4000-8003-00000000000b' = any(pg_temp.board_ids(pg_temp.mcp('legacy', 'search', '{"query":"workspace B"}'))),
          'legacy: search finds workspace-B content (control)');
select is(jsonb_array_length(pg_temp.mcp('ws_a', 'search', '{"query":"workspace B"}')->'data'->'items'), 0,
          'A-scoped: search returns nothing from workspace B');
select is(pg_temp.board_ids(pg_temp.mcp('ws_a', 'search', '{"query":"Seed card 1","limit":200}'))
            && array['5eed0000-0000-4000-8003-00000000000b'::uuid], false,
          'A-scoped: a query matching both workspaces returns only A boards');

-- ── list_notifications ──────────────────────────────────────────────────
select is(array(select (i->>'id')::uuid from jsonb_array_elements(pg_temp.mcp('ws_a', 'list_notifications')->'data'->'items') i),
          array['5eed0000-0000-4000-800a-0000000000a1'::uuid], 'A-scoped: list_notifications returns only the A notification');

-- ── create_card ─────────────────────────────────────────────────────────
select throws_ok($$select pg_temp.mcp('ws_a', 'create_card', '{"list_id":"5eed0000-0000-4000-8004-0000000000b1","title":"leak"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'A-scoped: create_card on a B list refused');
select is((select count(*)::int from public.cards where board_id = '5eed0000-0000-4000-8003-00000000000b'), 5,
          'A-scoped: workspace B card count unchanged');
select ok((pg_temp.mcp('ws_a', 'create_card', '{"list_id":"5eed0000-0000-4000-8004-000000000011","title":"scoped ok"}')->>'ok')::boolean,
          'A-scoped: create_card on an A list works');
select throws_ok($$select pg_temp.mcp('legacy', 'create_card', '{"list_id":"5eed0000-0000-4000-8004-000000000041","title":"nope"}')$$,
                 'P0001', 'ORB_READ_ONLY', 'legacy: create_card on a view-only board refused with the read-only error');

-- ── account-only connection ─────────────────────────────────────────────
select is(jsonb_array_length(pg_temp.mcp('account', 'list_boards')->'data'->'items'), 0,
          'account-only: list_boards sees no boards (no workspace bucket)');
select throws_ok($$select pg_temp.mcp('account', 'get_board', '{"board_id":"5eed0000-0000-4000-8003-000000000001"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'account-only: get_board refused');
select throws_ok($$select pg_temp.mcp('account', 'create_card', '{"list_id":"5eed0000-0000-4000-8004-000000000011","title":"nope"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE', 'account-only: create_card refused');

-- A-26 / card #106 (0089): an account-only connection (scope {}, ws_ops =
-- only "*") is fail-closed. It used to read notifications from EVERY
-- workspace because an empty scope meant "unrestricted".
select is(array(select (i->>'id')::uuid from jsonb_array_elements(pg_temp.mcp('account', 'list_notifications')->'data'->'items') i
                where i->>'board_id' is not null),
          '{}'::uuid[], 'account-only: list_notifications returns no workspace-bound notifications');
select is(pg_temp.mcp('account', 'mark_all_notifications_read')->'data'->'marked', '0'::jsonb,
          'account-only: mark_all_notifications_read touches no workspace-bound notification');
select is((select scope from tok where k = 'account'), '{}'::uuid[], 'account-only token resolves to an EMPTY scope, not NULL');
select is((select scope from tok where k = 'legacy'), null::uuid[], 'legacy token without workspace_scope resolves to NULL (unrestricted)');
-- Account-bucket ops still work for an account-only connection.
select is(pg_temp.mcp('account', 'get_me')->'data'->'profile'->>'id', '5eed0000-0000-4000-8000-000000000003',
          'account-only: get_me works');
select is(jsonb_array_length(pg_temp.mcp('account', 'list_workspaces')->'data'->'items'), 2,
          'account-only: list_workspaces lists the user''s workspaces (the account-level grant)');
select is(array(select (i->>'id')::uuid from jsonb_array_elements(pg_temp.mcp('ws_a', 'list_workspaces')->'data'->'items') i),
          array['5eed0000-0000-4000-8001-00000000000a'::uuid], 'A-scoped: list_workspaces still lists only A');
-- Rollout window: an edge function deployed before 0089 sends [] for a
-- legacy unscoped token. mcp_exec reads that as NULL (ws_ops is null).
set local role service_role;
select ok('5eed0000-0000-4000-8001-00000000000b' = any(
            array(select (i->>'workspace_id')::uuid from jsonb_array_elements(
              public.mcp_exec('5eed0000-0000-4000-8000-000000000003', 'list_boards', '{}', '{}', null)->'data'->'items') i)),
          'legacy token sent with [] (pre-0089 edge function) stays unrestricted');
reset role;
-- The predicate itself.
select ok(public.mcp_scope_ok(null, '5eed0000-0000-4000-8001-00000000000b'), 'mcp_scope_ok: NULL scope = unrestricted');
select ok(not public.mcp_scope_ok('{}', '5eed0000-0000-4000-8001-00000000000b'), 'mcp_scope_ok: empty scope matches nothing');
select ok(not public.mcp_scope_ok('{5eed0000-0000-4000-8001-00000000000a}', null), 'mcp_scope_ok: a scoped connection never matches a null workspace');
-- A direct per-op call that omits the scope (the web path) is unrestricted:
-- RLS is its only gate.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select ok('5eed0000-0000-4000-8001-00000000000b' = any(
            array(select (i->>'workspace_id')::uuid from jsonb_array_elements(public.mcp_list_boards('5eed0000-0000-4000-8000-000000000003')->'data'->'items') i)),
          'direct per-op call without p_scope sees every workspace RLS allows');
reset role;
select is(array(select p.proname::text from pg_proc p
                where p.pronamespace = 'public'::regnamespace and p.proname like 'mcp\_%'
                  and pg_get_function_arguments(p.oid) like '%p_scope uuid[] DEFAULT ''{}''%' order by 1),
          '{}'::text[], 'every per-op p_scope defaults to NULL (unrestricted), not {}');
select is(array(select p.proname::text from pg_proc p
                where p.pronamespace = 'public'::regnamespace and p.prosrc ~ 'cardinality\(p_scope\) = 0 or' order by 1),
          '{}'::text[], 'no per-op function treats an empty scope as unrestricted');

-- ADR-5 / L0 rule 8: mcp_exec is the thin dispatcher (0083, restored by
-- 0088 after 0085's rebrand had redefined it from an older inline body).
select ok(p.prosrc ~ 'public\.mcp_list_boards\(' and p.prosrc ~ 'public\.mcp_list_notifications\(',
          'mcp_exec dispatches to the per-op functions')
  from pg_proc p where p.oid = 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)'::regprocedure;
select ok(p.prosrc !~* 'from\s+public\.(boards|cards|notifications)\b' and p.prosrc !~* '(insert\s+into|update|delete\s+from)\s+public\.',
          'mcp_exec carries no inline reads or writes')
  from pg_proc p where p.oid = 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)'::regprocedure;
select is(
  array(select m[1] from pg_proc p, regexp_matches(p.prosrc, 'when ''([a-z_]+)'' then\s+return public\.mcp_([a-z_]+)\(', 'g') m
        where p.oid = 'public.mcp_exec(uuid, text, jsonb, uuid[], jsonb, uuid)'::regprocedure and m[1] <> m[2]),
  '{}'::text[], 'every dispatch line calls mcp_<the same op>');
select is(
  array(select p.proname::text from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'flowdeck\.' order by 1),
  '{}'::text[], 'no function still reads or sets a flowdeck.* GUC (0085 renamed them to orbit.*)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prosrc like '%flowdeck.%'), 0,
          'no public function source mentions flowdeck.');
-- Every guard / provenance trigger and every flag setter speaks orbit.*:
-- the purge guards and purge paths use orbit.purge, the agent stamp and
-- mcp_exec use orbit.agent, and every agent trigger runs the orbit_ function.
select is(
  array(select p.proname::text from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname in ('guard_board_delete', 'guard_list_delete', 'guard_card_delete', 'guard_tag_delete',
                            'guard_team_delete', 'guard_workspace_delete', 'purge_board', 'purge_workspace_boards',
                            'mcp_merge_tags')
          and p.prosrc not like '%orbit.purge%'
        order by 1),
  '{}'::text[], 'purge guards and purge setters use orbit.purge');
select is(
  array(select p.proname::text from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.proname in ('orbit_mark_agent_origin', 'mcp_exec')
          and p.prosrc not like '%orbit.agent%'
        order by 1),
  '{}'::text[], 'the agent stamp and mcp_exec use orbit.agent');
select is(
  array(select t.tgrelid::regclass::text from pg_trigger t
        where t.tgname in ('events_agent', 'board_messages_agent', 'card_comments_agent', 'notifications_agent')
          and t.tgfoid <> 'public.orbit_mark_agent_origin()'::regprocedure
        order by 1),
  '{}'::text[], 'every agent-provenance trigger runs orbit_mark_agent_origin');
-- merge_tags stands the capsule guard down with orbit.purge (0088): the
-- owner merges perf into feature through the dispatcher.
set local role service_role;
select ok((public.mcp_exec('5eed0000-0000-4000-8000-000000000001', 'merge_tags',
             '{"source_tag_id":"5eed0000-0000-4000-8006-0000000000a3","target_tag_id":"5eed0000-0000-4000-8006-0000000000a2"}',
             '{}', null)->>'ok')::boolean,
          'owner: merge_tags through mcp_exec deletes the source tag past the capsule guard');
reset role;
select is((select count(*)::int from public.tags where id = '5eed0000-0000-4000-8006-0000000000a3'), 0, 'the merged source tag is gone');

-- 0122: both ENDS of a merge carry the scope AND the op grant, and a
-- source-tag delete the RLS refuses is the NOT_FOUND the old (dead)
-- branch promised — not a silent ok with the tag left standing.
-- Mia (member of BOTH workspaces, so both tags are visible to her)
-- with merge_tags granted on A only:
insert into tok (k, user_id, scope, ws_ops)
values ('ab_member', '5eed0000-0000-4000-8000-000000000003',
        array['5eed0000-0000-4000-8001-00000000000a'::uuid, '5eed0000-0000-4000-8001-00000000000b'::uuid],
        jsonb_build_object('5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('merge_tags'),
                           '5eed0000-0000-4000-8001-00000000000b', jsonb_build_array()));
select throws_ok($$select pg_temp.mcp('ab_member', 'merge_tags', '{"source_tag_id":"5eed0000-0000-4000-8006-0000000000a2","target_tag_id":"5eed0000-0000-4000-8006-0000000000b1"}')$$,
                 'P0001', 'ORB_OUT_OF_SCOPE',
                 'merge_tags granted on A only: an A→B merge refuses before naming workspace B');
-- The same grant set, held by the workspace-A owner, merges within A.
insert into tok (k, user_id, scope, ws_ops)
values ('ab_owner', '5eed0000-0000-4000-8000-000000000001',
        array['5eed0000-0000-4000-8001-00000000000a'::uuid, '5eed0000-0000-4000-8001-00000000000b'::uuid],
        jsonb_build_object('5eed0000-0000-4000-8001-00000000000a', jsonb_build_array('merge_tags'),
                           '5eed0000-0000-4000-8001-00000000000b', jsonb_build_array()));
select ok((pg_temp.mcp('ab_owner', 'merge_tags', '{"source_tag_id":"5eed0000-0000-4000-8006-0000000000a2","target_tag_id":"5eed0000-0000-4000-8006-0000000000a1"}')->>'ok')::boolean,
          'the same grant shape merges within its granted workspace');
-- A spare tag for the refused-delete case (the owner merge above took a2).
insert into public.tags (id, workspace_id, name, description)
values ('5eed0000-0000-4000-8006-0000000000a9', '5eed0000-0000-4000-8001-00000000000a', 'spare', 'for the 0122 member test');
-- A member (legacy token: scope NULL, op NULL) passes every connection
-- guard, but tags_delete_admin is owners/admins: the delete matches no
-- rows, and the op must say NOT_FOUND instead of answering ok.
select throws_ok($$select pg_temp.mcp('legacy', 'merge_tags', '{"source_tag_id":"5eed0000-0000-4000-8006-0000000000a9","target_tag_id":"5eed0000-0000-4000-8006-0000000000a1"}')$$,
                 'P0001', 'ORB_NOT_FOUND', 'member: a refused source-tag delete raises instead of answering ok');
select is((select count(*)::int from public.tags where id = '5eed0000-0000-4000-8006-0000000000a9'), 1,
          'the refused member merge left the source tag standing');
-- A fully-granted (legacy) connection still gets the cross-workspace
-- VALIDATION, unchanged — the op check passes on both workspaces.
select throws_ok($$select pg_temp.mcp('legacy', 'merge_tags', '{"source_tag_id":"5eed0000-0000-4000-8006-0000000000a9","target_tag_id":"5eed0000-0000-4000-8006-0000000000b1"}')$$,
                 'P0001', 'ORB_VALIDATION', 'legacy: a cross-workspace merge still reads VALIDATION');

-- 0123: the single-notification marks carry the same connection-scope
-- predicate as list_notifications and mark_all_notifications_read — a
-- scoped connection cannot reach a notification its scope never
-- granted (a1 lives on board A, b1 on board B; both are Mia's).
select throws_ok($$select pg_temp.mcp('ws_a', 'mark_notification_read', '{"notification_id":"5eed0000-0000-4000-800a-0000000000b1"}')$$,
                 'P0001', 'ORB_NOT_FOUND', 'A-scoped: marking the workspace-B notification read refuses');
select ok((pg_temp.mcp('ws_a', 'mark_notification_read', '{"notification_id":"5eed0000-0000-4000-800a-0000000000a1"}')->>'ok')::boolean,
          'A-scoped: marking the workspace-A notification read works');
select is((select seen_at is null from pg_temp.notices where id = '5eed0000-0000-4000-800a-0000000000b1'), true,
          'A-scoped: the out-of-scope notification is untouched');
select throws_ok($$select pg_temp.mcp('account', 'mark_notification_unread', '{"notification_id":"5eed0000-0000-4000-800a-0000000000a1"}')$$,
                 'P0001', 'ORB_NOT_FOUND', 'account-only: every workspace-bound notification is out of reach');
select ok((pg_temp.mcp('legacy', 'mark_notification_unread', '{"notification_id":"5eed0000-0000-4000-800a-0000000000b1"}')->>'ok')::boolean,
          'legacy: the unscoped connection keeps its unrestricted reach');

select * from finish();
rollback;
