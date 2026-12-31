-- 0178: who may add, read and remove a file, and what happens to its bytes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);
-- Olivia owns workspace Alpha; Mia is a member; the outsider is in neither.
\set olivia '\'5eed0000-0000-4000-8000-000000000001\''
\set mia '\'5eed0000-0000-4000-8000-000000000003\''
\set roadmap '\'5eed0000-0000-4000-8003-000000000001\''
-- Only what this test removes counts (rolled back at the end).
delete from public.file_trash;
create temp table t (k text primary key, id uuid) on commit drop;
grant all on t to authenticated;
insert into t select 'card', id from public.cards where board_id = :roadmap and number = 1;
insert into t values ('stranger', gen_random_uuid());
insert into auth.users (id, email) select id, 'files-stranger@orbit.test' from t where k = 'stranger';
create function pg_temp.be(p uuid) returns void language sql as
  $$ select set_config('request.jwt.claims', jsonb_build_object('sub', p, 'role', 'authenticated')::text, true) $$;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from t where k = p $$;
create function pg_temp.arrive(p uuid, p_size int, p_mime text) returns void language sql security definer as
  $$ insert into storage.objects (bucket_id, name, metadata)
     values ('files', p::text, jsonb_build_object('size', p_size, 'mimetype', p_mime)) $$;
create function pg_temp.chat(p_name text, p_size bigint, p_mime text) returns uuid language sql as
  $$ select public.start_file(jsonb_build_object('board_id', '5eed0000-0000-4000-8003-000000000001',
       'name', p_name, 'size', p_size, 'mime', p_mime)) $$;

create function pg_temp.why(p_sql text) returns text language plpgsql as $f$
declare v_detail text;
begin
  execute p_sql;
  return 'nothing was wrong';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return sqlerrm || ' ' || coalesce(v_detail, '');
end $f$;

select pg_temp.be(:mia);
set local role authenticated;
insert into t select 'one', pg_temp.chat('a [plan](x).pdf', 1000, 'application/pdf');
select is((select name from public.files where id = pg_temp.id('one')), 'a plan x .pdf', 'the name cannot break its reference');
select alike(pg_temp.why($$ select public.finish_file(pg_temp.id('one')) $$), '%not arrived%', 'nothing arrived yet');
select lives_ok($$ insert into storage.objects (bucket_id, name, metadata) values ('files', pg_temp.id('one')::text, '{"size":900,"mimetype":"application/pdf"}') $$, 'its place takes the bytes');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('files', gen_random_uuid()::text) $$, '42501', null, 'no other place does');
select is(public.finish_file(pg_temp.id('one'))->>'reference', format('[a plan x .pdf](file:%s)', pg_temp.id('one')), 'it answers with what to write');
select is((select size from public.files where id = pg_temp.id('one')), 900::bigint, 'what arrived counts');
select alike(pg_temp.why($$ select pg_temp.chat('x.svg', 10, 'image/svg+xml') $$), '%Only images%', 'no SVG');
select alike(pg_temp.why($$ select pg_temp.chat('x.png', 11 * 1024 * 1024, 'image/png') $$), '%Too large%', 'a picture over 10 MB');
select lives_ok($$ select pg_temp.chat('x.mp4', 11 * 1024 * 1024, 'video/mp4') $$, 'a video may');
select alike(pg_temp.why($$ select pg_temp.chat('x.mp4', 26 * 1024 * 1024, 'video/mp4') $$), '%Too large%', 'but not over 25 MB');
insert into t select 'lie', pg_temp.chat('x.png', 10, 'image/png');
select pg_temp.arrive(pg_temp.id('lie'), 5000, 'image/png');
select alike(pg_temp.why($$ select public.finish_file(pg_temp.id('lie')) $$), '%announced%', 'larger than announced');

select pg_temp.be(:olivia);
select is((select count(*)::int from public.files where id = pg_temp.id('one')), 0, 'nobody else sees one that is not sent');
select is((select count(*)::int from storage.objects where name = pg_temp.id('one')::text), 0, 'nor its bytes');

select pg_temp.be(:mia);
insert into t select 'message', (public.post_message((select id from public.channels where board_id = :roadmap and kind = 'board'),
  format('Look [a](file:%s)', pg_temp.id('one')))->>'id')::uuid;
select is((select message_id from public.files where id = pg_temp.id('one')), pg_temp.id('message'), 'sending it ties it to the message');
select pg_temp.be(:olivia);
select is((select count(*)::int from storage.objects where name = pg_temp.id('one')::text), 1, 'now others can open it');
select alike(pg_temp.why($$ select public.remove_file(pg_temp.id('one')) $$), '%cannot remove%', 'a sent one goes with its message');
select pg_temp.be(pg_temp.id('stranger'));
select is((select count(*)::int from public.files), 0, 'a stranger sees none');
select is((select count(*)::int from storage.objects where bucket_id = 'files'), 0, 'and opens none');
select alike(pg_temp.why($$ select pg_temp.chat('x.png', 10, 'image/png') $$), '%no access%', 'and adds none');

select pg_temp.be(:olivia);
insert into t select 'pinned', public.start_file(jsonb_build_object('card_id', pg_temp.id('card'), 'on_card', true, 'name', 'spec.pdf', 'size', 50, 'mime', 'application/pdf'));
select pg_temp.arrive(pg_temp.id('pinned'), 50, 'application/pdf');
select lives_ok($$ select public.finish_file(pg_temp.id('pinned')) $$, 'one on a card');
select pg_temp.be(:mia);
select is((select name from public.files where id = pg_temp.id('pinned')), 'spec.pdf', 'is there for everybody on the board');
select lives_ok($$ select public.remove_file(pg_temp.id('pinned')) $$, 'and who may edit the board may take it off');
select throws_ok($$ select public.claim_file_trash() $$, '42501', null, 'clearing away is not for people');
reset role;

update public.messages set body = 'Look' where id = pg_temp.id('message');
select is((select count(*)::int from public.files where id = pg_temp.id('one')), 0, 'taken out of the message, it is gone');
update public.files set created_at = now() - interval '2 days' where id = pg_temp.id('lie');
select set_eq($$ select * from public.claim_file_trash() $$,
  $$ select id from t where k in ('one', 'pinned', 'lie') $$, 'removed and forgotten ones are claimed');
select is((select count(*)::int from public.claim_file_trash()), 0, 'once');
select public.finish_file_trash(array[pg_temp.id('one')]);
select is((select count(*)::int from public.file_trash where file_id = pg_temp.id('one')), 0, 'and then forgotten');
select alike(pg_temp.why(format($$ insert into public.messages (channel_id, author, body, seq)
  select channel_id, author, repeat('[a](file:%s)', 1) || string_agg(format('[a](file:%%s)', gen_random_uuid()), ''), 999999
  from public.messages, generate_series(1, 5) where id = %L group by channel_id, author $$, gen_random_uuid(), pg_temp.id('message'))),
  '%At most 5%', 'five in one message');
insert into public.files (channel_id, uploader, name, mime, size, ready)
  select channel_id, author, 'big', 'video/mp4', 299 * 1024 * 1024, true from public.messages where id = pg_temp.id('message');
select pg_temp.be(:mia);
select alike(pg_temp.why($$ select pg_temp.chat('x.png', 2 * 1024 * 1024, 'image/png') $$), '%No space left%', 'a workspace has 300 MB');
select * from finish();
rollback;
