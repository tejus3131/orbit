-- 0155: a card is worked on by one agent at a time, and is found by its
-- links. Through mcp_exec, as the edge function calls it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

create temp table ids (k text primary key, v uuid) on commit drop;
insert into ids values
  ('mia', '5eed0000-0000-4000-8000-000000000003'),
  ('ws',  '5eed0000-0000-4000-8001-00000000000a');
create temp table got (k text primary key, v jsonb) on commit drop;
grant select, insert on ids, got to service_role, authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select v from ids where k = p $$;
create function pg_temp.got(p text) returns jsonb language sql as $$ select v from got where k = p $$;

insert into public.api_tokens (user_id, name, token_hash)
values (pg_temp.id('mia'), 'Triage bot', 'claims-test');
insert into ids select 'token', id from public.api_tokens where token_hash = 'claims-test';

create function pg_temp.mcp(p_op text, p_arg jsonb default '{}') returns jsonb
language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  select public.mcp_exec(pg_temp.id('mia'), p_op, p_arg, null, null, pg_temp.id('token')) into r;
  set local role service_role;
  return r->'data';
end $$;
create function pg_temp.card(p text) returns jsonb language sql as $$ select jsonb_build_object('card_id', pg_temp.id(p)) $$;

insert into ids select 'board', (pg_temp.mcp('create_board',
  jsonb_build_object('name', 'Claims', 'workspace_id', pg_temp.id('ws')))->>'board_id')::uuid;
insert into ids select 'list', (pg_temp.mcp('create_list',
  jsonb_build_object('board_id', pg_temp.id('board'), 'name', 'Queue'))->>'list_id')::uuid;
insert into ids select 'low', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'low', 'priority', 'low'))->>'card_id')::uuid;
insert into ids select 'urgent', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'urgent', 'priority', 'urgent'))->>'card_id')::uuid;
insert into ids select 'none', (pg_temp.mcp('create_card', jsonb_build_object(
  'list_id', pg_temp.id('list'), 'title', 'none'))->>'card_id')::uuid;

-- ── what makes two links the same ───────────────────────────────────────
select is(public.card_link_key('https://github.com/Acme/App/pull/12/files#diff-1'), 'github.com/acme/app/pull/12',
          'a pull request is the same from any of its pages');
select is(public.card_link_key('http://www.X.com:80/a/#top'), 'x.com/a', 'scheme, www, port, slash and anchor do not count');
select isnt(public.card_link_key('https://x.com/a?q=1'), public.card_link_key('https://x.com/a?q=2'), 'the query does');
select is(public.card_link_key('javascript:alert(1)'), null, 'only web addresses are links');
select is(public.card_link_key('https://user:pass@x.com/a'), null, 'and none that carries a login');

-- ── links ───────────────────────────────────────────────────────────────
select is(pg_temp.mcp('add_card_link', pg_temp.card('low') || '{"url":"https://github.com/acme/app/pull/12","title":"The fix"}')
          , pg_temp.card('low') || '{"added":true,"links":[{"url":"https://github.com/acme/app/pull/12","title":"The fix"}]}'::jsonb,
          'a link is added, and its key stays inside');
select is(pg_temp.mcp('add_card_link', pg_temp.card('low') || '{"url":"https://github.com/acme/app/pull/12/files"}')->>'added', 'false',
          'the same link again changes nothing');
select is((select count(*)::int from public.events where card_id = pg_temp.id('low') and kind = 'link_added'), 1, 'and is logged once');
select throws_ok($$select pg_temp.mcp('add_card_link', pg_temp.card('urgent') || '{"url":"https://github.com/acme/app/pull/12"}')$$,
                 'P0001', 'ORB_CONFLICT', 'another open card of the board may not take it');
select throws_ok($$select pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'dup',
                     'links', '[{"url":"https://github.com/acme/app/pull/12"}]'::jsonb))$$,
                 'P0001', 'ORB_CONFLICT', 'nor may a new one');
select throws_ok($$select pg_temp.mcp('add_card_link', pg_temp.card('low') || '{"url":"javascript:alert(1)"}')$$,
                 'P0001', 'ORB_VALIDATION', 'a link that is not a web address is refused');
insert into ids select 'linked', (pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'linked',
  'links', '[{"url":"https://x.com/a"},{"url":"https://x.com/a/"},{"url":"https://x.com/b"}]'::jsonb))->>'card_id')::uuid;
select is(jsonb_array_length(pg_temp.mcp('get_card', pg_temp.card('linked'))->'links'), 2, 'create_card takes links and drops repeats');
select throws_ok($$select pg_temp.mcp('create_card', jsonb_build_object('list_id', pg_temp.id('list'), 'title', 'x', 'tag_ids', 'text'))$$,
                 'P0001', 'ORB_VALIDATION', 'a list that is not one refuses the call instead of being left out');
select is(pg_temp.mcp('find_cards_by_link', '{"url":"http://github.com/acme/app/pull/12/checks"}')->'items'->0->>'id',
          pg_temp.id('low')::text, 'a card is found by its link');
select is(jsonb_array_length(pg_temp.mcp('find_cards_by_link', '{"url":"https://github.com/acme/app/pull/1"}')->'items'), 0,
          'and not by a link that only starts the same');
select is(pg_temp.mcp('remove_card_link', pg_temp.card('linked') || '{"url":"https://x.com/a"}')->'links',
          '[{"url":"https://x.com/b"}]'::jsonb, 'a link is removed');
select is(pg_temp.mcp('remove_card_link', pg_temp.card('linked') || '{"url":"https://x.com/a"}')->>'removed', 'false', 'once');
reset role;
select throws_ok($$update public.cards set links = '[{"url":"javascript:alert(1)","key":"x"}]' where id = pg_temp.id('low')$$,
                 '23514', null, 'the table itself refuses a link the app could not open safely');

-- ── claims ──────────────────────────────────────────────────────────────
insert into got select 'claim', pg_temp.mcp('claim_card', pg_temp.card('low') || '{"ttl_seconds":600,"label":"run  7"}');
select ok(pg_temp.got('claim')->>'claim_token' is not null, 'a claim answers with its token');
select is(pg_temp.mcp('get_card', pg_temp.card('low'))->'claim'->>'label', 'run 7', 'the card says who works on it');
select is(pg_temp.mcp('get_card', pg_temp.card('low'))->'claim'->>'connection_name', 'Triage bot', 'and through which connection');
select ok(not pg_temp.mcp('get_card', pg_temp.card('low'))->'claim' ? 'key', 'but nothing of the token');
select throws_ok($$select pg_temp.mcp('claim_card', pg_temp.card('low') || '{"ttl_seconds":600}')$$,
                 'P0001', 'ORB_CONFLICT', 'a second claim is refused');
select throws_ok($$select pg_temp.mcp('claim_card', pg_temp.card('low') || jsonb_build_object('ttl_seconds', 600, 'claim_token', gen_random_uuid()))$$,
                 'P0001', 'ORB_CONFLICT', 'so is a renewal with the wrong token');
select is(pg_temp.mcp('claim_card', pg_temp.card('low') || jsonb_build_object('ttl_seconds', 900, 'claim_token', pg_temp.got('claim')->>'claim_token'))->>'renewed',
          'true', 'the holder renews');
select is(pg_temp.mcp('get_card', pg_temp.card('low'))->'claim'->>'label', 'run 7', 'and keeps the label');
select is((select count(*)::int from public.events where card_id = pg_temp.id('low') and kind = 'claimed'), 1, 'a renewal is not news');
select throws_ok($$select pg_temp.mcp('claim_card', pg_temp.card('none') || '{"ttl_seconds":5}')$$,
                 'P0001', 'ORB_VALIDATION', 'a claim lasts at least 30 seconds');
select throws_ok($$select pg_temp.mcp('release_card', pg_temp.card('low'))$$, 'P0001', 'ORB_CONFLICT', 'an agent cannot release without the token');
select is(pg_temp.mcp('release_card', pg_temp.card('low') || jsonb_build_object('claim_token', pg_temp.got('claim')->>'claim_token'))->>'released',
          'true', 'the holder releases');
select is(pg_temp.mcp('release_card', pg_temp.card('low'))->>'released', 'false', 'releasing a free card is fine');

-- expiry needs no clean-up
select is(pg_temp.mcp('claim_card', pg_temp.card('low') || '{"ttl_seconds":600}')->>'renewed', 'false', 'claimed again');
reset role;
update public.cards set claim = claim || '{"expires_at":"2020-01-01T00:00:00Z"}' where id = pg_temp.id('low');
select is(pg_temp.mcp('get_card', pg_temp.card('low'))->'claim', 'null'::jsonb, 'an expired claim reads as none');
select is(pg_temp.mcp('claim_card', pg_temp.card('low') || '{"ttl_seconds":600}')->>'renewed', 'false', 'and is free to take');

-- the next card of a list
insert into got select 'next', pg_temp.mcp('claim_next_card', jsonb_build_object('list_id', pg_temp.id('list'), 'ttl_seconds', 600));
select is(pg_temp.got('next')->'card'->>'id', pg_temp.id('urgent')::text, 'the most urgent free card comes first');
select is(pg_temp.mcp('claim_next_card', jsonb_build_object('list_id', pg_temp.id('list'), 'ttl_seconds', 600))->'card'->>'id',
          pg_temp.id('none')::text, 'then the rest, past the claimed ones');
select is(pg_temp.mcp('claim_next_card', jsonb_build_object('list_id', pg_temp.id('list'), 'ttl_seconds', 600))->'card'->>'id',
          pg_temp.id('linked')::text, 'in board order');
select is(pg_temp.mcp('claim_next_card', jsonb_build_object('list_id', pg_temp.id('list'), 'ttl_seconds', 600)),
          '{"claimed":false}'::jsonb, 'and nothing when the list is all taken');

-- resolving ends the work, and frees the link
select lives_ok($$select pg_temp.mcp('resolve_card', pg_temp.card('low'))$$, 'resolved');
select is((select claim from public.cards where id = pg_temp.id('low')), null, 'resolving ends the claim');
select throws_ok($$select pg_temp.mcp('claim_card', pg_temp.card('low') || '{"ttl_seconds":600}')$$,
                 'P0001', 'ORB_PRECONDITION', 'a resolved card is not claimed');
select is(pg_temp.mcp('add_card_link', pg_temp.card('urgent') || '{"url":"https://github.com/acme/app/pull/12"}')->>'added',
          'true', 'a link on a resolved card is free for an open one');

select * from finish();
rollback;
