-- 29: the sign-in flow (card #223). The screen offers a passkey and an
-- email link to every visitor, and the database is out of the
-- pre-sign-in business entirely: the email-status RPC is gone, so no
-- caller — signed-out or signed-in — can reach it. The passkey flag the
-- post-sign-in prompt reads stays synced by its trigger.
begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

-- The lookup is gone from public altogether.
select is(
  (select p.proname::text
     from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname = 'auth_check_email'),
  null::text,
  'the auth_check_email function is gone');

-- A signed-out caller (anon, the role the pre-session browser speaks)
-- cannot reach it: there is nothing to call.
set local role anon;
select throws_ok(
  $$select public.auth_check_email('someone@example.test')$$,
  '42883', null,
  'a signed-out caller cannot call the lookup');
reset role;

-- A signed-in caller gets the same refusal — the flow needs no branch
-- for either.
set local role authenticated;
select throws_ok(
  $$select public.auth_check_email('someone@example.test')$$,
  '42883', null,
  'a signed-in caller cannot call the lookup either');
reset role;

-- The add-a-passkey prompt still reads a synced flag: registering a
-- passkey flips profiles.has_passkey through the 0010 trigger.
select is(
  (select t.tgname::text
     from pg_trigger t
     join pg_class c on c.oid = t.tgrelid
    where c.relname = 'webauthn_credentials'
      and not t.tgisinternal),
  'on_webauthn_credential_change',
  'the passkey-flag trigger stays armed');

select * from finish();
rollback;
