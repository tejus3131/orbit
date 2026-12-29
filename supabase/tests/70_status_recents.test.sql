-- 0169: a status needs both halves, and the last ones come back to pick again.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select set_config('request.jwt.claims',
  '{"sub":"5eed0000-0000-4000-8000-000000000001","role":"authenticated"}', true);
delete from public.status_settings where account_id = '5eed0000-0000-4000-8000-000000000001';
set local role authenticated;

select throws_like($$ select public.set_my_status('{"emoji":"🌴"}') $$, '%VALIDATION%', 'an emoji alone is refused');
select throws_like($$ select public.set_my_status('{"label":"Away"}') $$, '%VALIDATION%', 'a text alone too');
select lives_ok($$ select public.set_my_status('{"dnd":true}') $$, 'neither is fine: do not disturb alone');
select is(public.get_my_status()->'recents', '[]'::jsonb, 'and is nothing to pick again');

select public.set_my_status(jsonb_build_object('emoji', 'e', 'label', 'l' || n, 'minutes', 30)) from generate_series(1, 6) n;
select is(jsonb_array_length(public.get_my_status()->'recents'), 5, 'the last five stay');
select public.set_my_status('{"emoji":"e","label":"l4","minutes":100,"after":"today"}');
select is(public.get_my_status()->'recents'->0, '{"emoji":"e","label":"l4","dnd":false,"after":"today"}'::jsonb,
  'one used again moves to the front with its new time');
select is(jsonb_array_length(public.get_my_status()->'recents'), 5, 'and is there once');

select is(public.mcp_save_status_preset('5eed0000-0000-4000-8000-000000000001',
  '{"emoji":"e","label":"saved","minutes":45}')->'data'->'presets'->0->>'after', '45', 'a saved one remembers how long');
select throws_like($$ select public.mcp_save_status_preset('5eed0000-0000-4000-8000-000000000001', '{"emoji":"e","label":""}') $$,
  '%VALIDATION%', 'and needs both halves');
select * from finish();
rollback;
