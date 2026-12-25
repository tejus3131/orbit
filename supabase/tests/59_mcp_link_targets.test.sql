-- 0157: where an id of an MCP answer lives. Only the edge function may ask.
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

create temp table w as
select c.id as card, c.board_id as board, c.list_id as list from public.cards c
where c.board_id = '5eed0000-0000-4000-8003-000000000001' limit 1;
create temp table m (k text, id uuid);
insert into m select 'comment', gen_random_uuid() union all select 'chat', gen_random_uuid()
  union all select 'gone', gen_random_uuid();
insert into public.messages (id, channel_id, author, body, seq, deleted_at)
select m.id, ch.id, '5eed0000-0000-4000-8000-000000000003', 'x', 9000 + row_number() over (), case when m.k = 'gone' then now() end
from m, w join public.channels ch on ch.board_id = w.board and ch.kind = 'board' where m.k <> 'comment';
insert into public.messages (id, channel_id, author, body, seq)
select m.id, ch.id, '5eed0000-0000-4000-8000-000000000003', 'x', 9000 from m, w join public.channels ch on ch.card_id = w.card where m.k = 'comment';

create function pg_temp.at(p uuid) returns text language sql as $$
  select concat_ws(' ', case when t.board_id = w.board then 'board' end, case when t.card_id = w.card then 'card' end,
                   case when t.message_id = p then 'message' end)
  from w, public.mcp_link_targets(array[p]) t $$;
select is((select pg_temp.at(card) from w), 'board card', 'a card is on its board');
select is((select pg_temp.at(list) from w), 'board', 'a list opens its board');
select is((select pg_temp.at(id) from m where k = 'comment'), 'board card message', 'a comment is on its card');
select is((select pg_temp.at(id) from m where k = 'chat'), 'board message', 'a chat message is on its board');
select is((select pg_temp.at(id) from m where k = 'gone'), null, 'a deleted message has no link');
select ok(not has_function_privilege('authenticated', 'public.mcp_link_targets(uuid[])', 'execute'),
          'people cannot ask it about ids they were not given');
select * from finish();
rollback;
