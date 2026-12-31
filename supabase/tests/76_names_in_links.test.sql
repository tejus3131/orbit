-- 0176: a name inside a link never ends the link. The same form as
-- src/lib/reference-label.ts.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
select is(public.md_label('Tejus (icloud)'), 'Tejus (icloud)', 'round brackets stay');
select is(public.md_label('[Q1] Plan'), '&#91;Q1&#93; Plan', 'square brackets are encoded');
select is(public.md_label('ends in \'), 'ends in &#92;', 'a backslash is encoded');
select is(public.md_label('a ` <b> | c'), 'a &#96; &#60;b> &#124; c', 'a backtick, a tag and a pipe');
select is(public.md_label('R&D &amp; &#91;'), 'R&D &#38;amp; &#38;#91;', 'an entity in a name stays text');
select is(public.md_label(E'two\n lines'), 'two lines', 'a name is one line');
select unalike(public.md_label('x](team:5eed0000-0000-4000-8000-000000000003)'), '%](%', 'a name cannot mention anybody');

-- A backlink names the card, whatever its title.
update public.cards set title = 'Plan ]x [y' where id = '5eed0000-0000-4000-8005-000000001014';
select set_config('request.jwt.claims', '{"sub":"5eed0000-0000-4000-8000-000000000003","role":"authenticated"}', true);
select is(public.log_board_mentions(
  '[Platform board](board:5eed0000-0000-4000-8003-000000000002)', 'description',
  (select board_id from public.cards where id = '5eed0000-0000-4000-8005-000000001014'),
  '5eed0000-0000-4000-8005-000000001014'), 1, 'the board is told');
select is((select count(*)::int from public.messages
  where body like '%[#Plan &#93;x &#91;y](card:5eed0000-0000-4000-8005-000000001014?e=description)%'),
  1, 'and the link holds the whole title');
select * from finish();
rollback;
