-- 0099: invites are bound to the invited email and expire. The accept
-- RPC refuses anyone whose signed-in address differs (case-insensitive),
-- refuses once the seven-day window passes, and re-checks the invite
-- domain allowlist at accept time. A resend (the web Reinvite button or
-- MCP invite_member, both upserts on workspace_id+email) returns an
-- expired invite to pending with a fresh window. Rolls back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

-- One authenticated session; act_as swaps the acting user (and the
-- email claim the binding check reads).
create function pg_temp.act_as(p_sub uuid, p_email text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', p_sub, 'role', 'authenticated', 'email', p_email)::text, true);
$$;

-- Fixtures: Olivia owns Seed Alpha; Mia and Vic are members; Otto is
-- not. Tokens are explicit so each acceptance names its invite. The
-- fresh invites omit expires_at — the seven-day default is under test.
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
set local role authenticated;

insert into public.workspace_invites (workspace_id, email, role, token, invited_by)
values ('5eed0000-0000-4000-8001-00000000000a', 'mixed@example.test', 'member',
        'j13wrongacct', '5eed0000-0000-4000-8000-000000000001');
insert into public.workspace_invites (workspace_id, email, role, token, invited_by)
values ('5eed0000-0000-4000-8001-00000000000a', 'fresh@example.test', 'member',
        'j13fresh', '5eed0000-0000-4000-8000-000000000001');
insert into public.workspace_invites (workspace_id, email, role, token, invited_by, expires_at)
values ('5eed0000-0000-4000-8001-00000000000a', 'outsider@example.test', 'member',
        'j13expired', '5eed0000-0000-4000-8000-000000000001', now() - interval '1 hour');
insert into public.workspace_invites (workspace_id, email, role, token, invited_by)
values ('5eed0000-0000-4000-8001-00000000000a', 'disallowed@example.test', 'member',
        'j13allowlist', '5eed0000-0000-4000-8000-000000000001');

-- ── invite rows are not the addressee's to edit ──────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
update public.workspace_invites
   set role = 'admin', expires_at = now() + interval '1 year'
 where token = 'j13expired';

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select is(
  (select i.role = 'member' and i.expires_at < now()
     from public.workspace_invites i where i.token = 'j13expired'),
  true,
  'the addressee cannot change the role or window of their invite');

-- ── the refusal never carries the full invited address ───────────────
create function pg_temp.refusal_detail(p_token text) returns text language plpgsql as $$
declare v_detail text;
begin
  perform public.accept_workspace_invite(p_token);
  return null;
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end;
$$;

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select ok(
  pg_temp.refusal_detail('j13wrongacct') like '%m***@example.test%'
    and pg_temp.refusal_detail('j13wrongacct') not like '%mixed@%',
  'the wrong-account refusal carries a masked address only');

-- ── the binding: only the invited address may accept ──────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'member@example.test');
select throws_ok(
  $$select public.accept_workspace_invite('j13wrongacct')$$,
  'P0001', 'ORB_FORBIDDEN',
  'an account whose email differs from the invite is refused');

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000003', 'Mixed@Example.Test');
select is(
  public.accept_workspace_invite('j13wrongacct'),
  '5eed0000-0000-4000-8001-00000000000a'::uuid,
  'the address match is case-insensitive');

-- ── the expiry: seven days, then refused ──────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000005', 'outsider@example.test');
select throws_ok(
  $$select public.accept_workspace_invite('j13expired')$$,
  'P0001', 'ORB_PRECONDITION',
  'an invite past its expiry is refused');

-- ── the allowlist re-check at accept time ─────────────────────────────
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
update public.workspaces set invite_domains = array['allowed.test']
  where id = '5eed0000-0000-4000-8001-00000000000a';

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'disallowed@example.test');
select throws_ok(
  $$select public.accept_workspace_invite('j13allowlist')$$,
  'P0001', 'ORB_FORBIDDEN',
  'a domain the workspace disallows is refused at accept time');

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
update public.workspaces set invite_domains = '{}'
  where id = '5eed0000-0000-4000-8001-00000000000a';

-- ── a fresh invite: default window, accepted by its addressee ─────────
select ok(
  (select i.expires_at > now() + interval '6 days'
     from public.workspace_invites i where i.token = 'j13fresh'),
  'a fresh invite expires about seven days out');

select pg_temp.act_as('5eed0000-0000-4000-8000-000000000004', 'fresh@example.test');
select is(
  public.accept_workspace_invite('j13fresh'),
  '5eed0000-0000-4000-8001-00000000000a'::uuid,
  'a fresh invite is accepted by its addressee');

-- ── a resend returns an expired invite to pending, freshly windowed ──
select pg_temp.act_as('5eed0000-0000-4000-8000-000000000001', 'owner@example.test');
select is(
  public.mcp_invite_member(
    '5eed0000-0000-4000-8000-000000000001'::uuid,
    jsonb_build_object('workspace_id', '5eed0000-0000-4000-8001-00000000000a',
                       'email', 'outsider@example.test'),
    null, null) ->> 'ok',
  'true',
  'the MCP re-invite upsert is the resend');

select is(
  (select i.status = 'pending' and i.expires_at > now() + interval '6 days'
     from public.workspace_invites i
    where i.workspace_id = '5eed0000-0000-4000-8001-00000000000a'
      and i.email = 'outsider@example.test'),
  true,
  'a resend returns an expired invite to pending with a fresh window');

select * from finish();
rollback;
