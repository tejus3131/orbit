-- 80: agents in direct messages and channels (0183, ADR-0056). Nothing without
-- the permission that names them, and with it only what their person may do,
-- only in that workspace, and only through these tools.
-- Seeded in workspace A: Olivia owns it, Adam is an admin, Mia and Vic are
-- members. Nora is in A and in none of these.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

create temp table made (k text primary key, v text) on commit drop;
grant all on made to authenticated;
create function pg_temp.got(p text) returns text language sql as $$ select v from made where k = p $$;
create function pg_temp.person(p_account uuid) returns uuid language sql as $$
  select public.person_of('5eed0000-0000-4000-8001-00000000000a', p_account) $$;
insert into made values
  ('mia', pg_temp.person('5eed0000-0000-4000-8000-000000000003')::text),
  ('vic', pg_temp.person('5eed0000-0000-4000-8000-000000000004')::text),
  ('adam', pg_temp.person('5eed0000-0000-4000-8000-000000000002')::text);

/* What Mia's agent gets for a call, with these permissions in workspace A. */
create function pg_temp.ask(p_ops text[], p_op text, p_arg jsonb default '{}', p_where text default '5eed0000-0000-4000-8001-00000000000a')
returns jsonb language plpgsql as $f$
declare v jsonb; v_detail text;
begin
  perform set_config('role', 'service_role', true);
  v := public.mcp_exec('5eed0000-0000-4000-8000-000000000003', p_op, p_arg,
         case when p_ops is null then null else array[p_where::uuid] end,
         case when p_ops is null then null else jsonb_build_object(p_where, to_jsonb(p_ops)) end);
  perform set_config('role', 'postgres', true);
  return v->'data';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return to_jsonb(sqlerrm || ' ' || coalesce(v_detail, ''));
end $f$;
create function pg_temp.reading() returns text[] language sql as $$
  select array['list_conversations', 'get_conversation', 'list_conversation_messages'] $$;
create function pg_temp.writing() returns text[] language sql as $$
  select pg_temp.reading() || array['post_conversation_message', 'edit_conversation_message', 'delete_conversation_message',
    'mark_conversation_read', 'set_conversation_level', 'open_direct_message', 'create_channel', 'update_channel',
    'join_channel', 'set_channel_person'] $$;

-- As people: Mia and Vic have one, Adam and Vic another.
create function pg_temp.be(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p, 'role', 'authenticated')::text, true);
end $$;
select pg_temp.be('5eed0000-0000-4000-8000-000000000004');
insert into made values ('ours', public.open_dm('5eed0000-0000-4000-8001-00000000000a', array[pg_temp.got('mia')::uuid])::text);
insert into made values ('said', public.post_message(pg_temp.got('ours')::uuid, 'quiet words for Mia')->>'id');
insert into made values ('theirs', public.open_dm('5eed0000-0000-4000-8001-00000000000a', array[pg_temp.got('adam')::uuid])::text);
select public.post_message(pg_temp.got('theirs')::uuid, 'not for Mia');

-- ── without the permission ───────────────────────────────────────────────
select alike(pg_temp.ask(array['list_boards', 'search', 'get_cards'], 'list_conversations')::text, '%OUT_OF_SCOPE%', 'other permissions do not open them');
select alike(pg_temp.ask(null, 'list_conversations')::text, '%OUT_OF_SCOPE%', 'nor does a connection from before permission lists');
select alike(pg_temp.ask(null, 'list_conversation_messages', jsonb_build_object('conversation_id', pg_temp.got('ours')))::text, '%OUT_OF_SCOPE%', 'which may do everything else');
select alike(pg_temp.ask(pg_temp.reading(), 'post_conversation_message', jsonb_build_object('conversation_id', pg_temp.got('ours'), 'body', 'x'))::text, '%OUT_OF_SCOPE%', 'reading is not writing');
select alike(pg_temp.ask(array['post_conversation_message'], 'list_conversation_messages', jsonb_build_object('conversation_id', pg_temp.got('ours')))::text, '%OUT_OF_SCOPE%', 'and writing is not reading');
select alike(pg_temp.ask(pg_temp.reading(), 'list_conversation_messages', jsonb_build_object('conversation_id', pg_temp.got('ours')), '5eed0000-0000-4000-8001-00000000000b')::text, '%NOT_FOUND%', 'given for another workspace, it does not count here');
select is(jsonb_array_length(pg_temp.ask(pg_temp.reading(), 'list_conversations', '{}', '5eed0000-0000-4000-8001-00000000000b')->'items'), 0, 'and lists nothing of this one');
select is(public.agent_talk_in('list_conversations', null, '{"*": ["list_conversations"]}'), '{}'::uuid[], 'it is never given for the account as a whole');

-- ── with it ──────────────────────────────────────────────────────────────
select ok(pg_temp.ask(pg_temp.reading(), 'list_conversations')->'items' @> jsonb_build_array(jsonb_build_object('conversation_id', pg_temp.got('ours'), 'kind', 'direct_message')), 'the agent sees her conversation');
select ok(not pg_temp.ask(pg_temp.reading(), 'list_conversations')->'items' @> jsonb_build_array(jsonb_build_object('conversation_id', pg_temp.got('theirs'))), 'and not one she is not in');
select is(pg_temp.ask(pg_temp.reading(), 'list_conversation_messages', jsonb_build_object('conversation_id', pg_temp.got('ours')))->'items'->0->>'body', 'quiet words for Mia', 'reads what was said');
select alike(pg_temp.ask(pg_temp.reading(), 'list_conversation_messages', jsonb_build_object('conversation_id', pg_temp.got('theirs')))::text, '%NOT_FOUND%', 'nothing of the other one');
select alike(pg_temp.ask(pg_temp.reading(), 'get_conversation', jsonb_build_object('conversation_id', pg_temp.got('theirs')))::text, '%NOT_FOUND%', 'not even that it exists');
select is(jsonb_array_length(pg_temp.ask(pg_temp.reading(), 'get_conversation', jsonb_build_object('conversation_id', pg_temp.got('ours')))->'people'), 2, 'and who is in it');
select is((select count(*)::int from public.channel_state where channel_id = pg_temp.got('ours')::uuid and team_id = pg_temp.got('mia')::uuid and last_read_seq > 0), 0, 'its reading marks nothing as read');

-- ── every other tool stays blind ─────────────────────────────────────────
select is(jsonb_array_length(coalesce(pg_temp.ask(pg_temp.writing() || array['search'], 'search', '{"query": "quiet words"}')->'items', '[]')), 0, 'search does not find it, whatever was ticked');
select is(pg_temp.ask(pg_temp.writing() || array['search'], 'search', '{"query": "quiet words"}')::text like '%quiet words for%', false, 'in no part of its answer');
select alike(pg_temp.ask(pg_temp.writing() || array['edit_board_message'], 'edit_board_message', jsonb_build_object('message_id', pg_temp.got('said'), 'body', 'x'))::text, '%NOT_FOUND%', 'the tools for board chat do not reach it');

-- ── writing ──────────────────────────────────────────────────────────────
insert into made values ('answer', pg_temp.ask(pg_temp.writing(), 'post_conversation_message', jsonb_build_object('conversation_id', pg_temp.got('ours'), 'body', 'from her agent'))->>'message_id');
select is((select agent::text || ' ' || (author = pg_temp.got('mia')::uuid)::text from public.messages where id = pg_temp.got('answer')::uuid), 'true true', 'it writes as her, marked as an agent');
select is(pg_temp.ask(pg_temp.writing(), 'edit_conversation_message', jsonb_build_object('message_id', pg_temp.got('answer'), 'body', 'better'))->>'edited', 'true', 'changes what it wrote');
select alike(pg_temp.ask(pg_temp.writing(), 'edit_conversation_message', jsonb_build_object('message_id', pg_temp.got('said'), 'body', 'x'))::text, '%NOT_FOUND%', 'not what Vic wrote');
select alike(pg_temp.ask(pg_temp.writing(), 'delete_conversation_message', jsonb_build_object('message_id', pg_temp.got('said')))::text, '%NOT_FOUND%', 'nor deletes that');
select is(pg_temp.ask(pg_temp.writing(), 'delete_conversation_message', jsonb_build_object('message_id', pg_temp.got('answer')))->>'deleted', 'true', 'its own it may');
select ok((pg_temp.ask(pg_temp.writing(), 'mark_conversation_read', jsonb_build_object('conversation_id', pg_temp.got('ours')))->>'read_to_seq')::int > 0, 'marks it as read when asked to');
select is(pg_temp.ask(pg_temp.writing(), 'open_direct_message', jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a', 'person_ids', jsonb_build_array(pg_temp.got('vic'))))->>'conversation_id', pg_temp.got('ours'), 'the same people are the same conversation');

-- ── who wrote it (0184) ──────────────────────────────────────────────────
select is(pg_temp.ask(pg_temp.writing(), 'post_conversation_message', jsonb_build_object('conversation_id', pg_temp.got('ours'), 'body', 'who'))->'message'->>'author_id', pg_temp.got('mia'), 'the answer names her person, as the list does');
select is(pg_temp.ask(array['post_board_message'], 'post_board_message', '{"board_id": "5eed0000-0000-4000-8003-000000000001", "body": "who"}')->'message'->>'author_id', pg_temp.got('mia'), 'in a board''s chat too');
select is(pg_temp.ask(array['add_comment'], 'add_comment', jsonb_build_object('card_id', (select c.id from public.cards c where c.board_id = '5eed0000-0000-4000-8003-000000000001' order by c.id limit 1), 'body', 'who'))->'message'->>'author_id', pg_temp.got('mia'), 'and on a card');
select set_config('orbit.agent', '', true);
select pg_temp.be('5eed0000-0000-4000-8000-000000000003');
select is(public.post_message(pg_temp.got('ours')::uuid, 'herself')->'message'->>'author_id', '5eed0000-0000-4000-8000-000000000003', 'the app still gets the account it compares with');

-- ── channels ─────────────────────────────────────────────────────────────
insert into made values ('channel', pg_temp.ask(pg_temp.writing(), 'create_channel', '{"workspace_id": "5eed0000-0000-4000-8001-00000000000a", "name": "agent made 80", "private": true}')->>'conversation_id');
select isnt(pg_temp.got('channel'), null, 'it makes a channel');
select is(pg_temp.ask(pg_temp.writing(), 'set_channel_person', jsonb_build_object('conversation_id', pg_temp.got('channel'), 'person_id', pg_temp.got('vic'), 'access', 'post'))->>'access', 'post', 'adds somebody');
select is(pg_temp.ask(pg_temp.writing(), 'update_channel', jsonb_build_object('conversation_id', pg_temp.got('channel'), 'topic', 'plans'))->>'topic', 'plans', 'and changes its topic');
select pg_temp.be('5eed0000-0000-4000-8000-000000000002');
insert into made values ('adams', public.create_channel('5eed0000-0000-4000-8001-00000000000a', 'adams own 80')::text);
select alike(pg_temp.ask(pg_temp.writing(), 'update_channel', jsonb_build_object('conversation_id', pg_temp.got('adams'), 'name', 'mine now'))::text, '%FORBIDDEN%', 'one she does not manage, it does not either');
select alike(pg_temp.ask(pg_temp.writing(), 'post_conversation_message', jsonb_build_object('conversation_id', pg_temp.got('adams'), 'body', 'x'))::text, '%READ_ONLY%', 'nor writes before joining');

-- ── files ────────────────────────────────────────────────────────────────
select alike(pg_temp.ask(array['add_comment', 'post_board_message', 'update_card'], 'add_file', jsonb_build_object('conversation_id', pg_temp.got('ours'), 'name', 'a.pdf', 'mime', 'application/pdf', 'size', 5))::text, '%NOT_FOUND%', 'permissions for boards add no file here');
insert into made values ('file', pg_temp.ask(pg_temp.writing(), 'add_file', jsonb_build_object('conversation_id', pg_temp.got('ours'), 'name', 'a.pdf', 'mime', 'application/pdf', 'size', 5))->>'file_id');
select is((select channel_id::text from public.files where id = pg_temp.got('file')::uuid), pg_temp.got('ours'), 'with this one it does');
update public.files set ready = true where id = pg_temp.got('file')::uuid;
select is(jsonb_array_length(pg_temp.ask(array['get_cards'], 'get_files', jsonb_build_object('file_ids', jsonb_build_array(pg_temp.got('file'))))->'items'), 0, 'reading cards does not show it');
select is(jsonb_array_length(pg_temp.ask(pg_temp.reading(), 'get_files', jsonb_build_object('file_ids', jsonb_build_array(pg_temp.got('file'))))->'items'), 1, 'reading conversations does');

select * from finish();
rollback;
