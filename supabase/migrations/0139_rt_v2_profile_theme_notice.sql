-- 0139: rt v2 — the own-profile notice on the personal topic (card #296).
--
-- The last browser `postgres_changes` binding (ThemeSync's own-profile
-- channel) is replaced here at the database layer: a change to the
-- profile's `theme`, `display_name`, `avatar_url` or `username` (what
-- that channel refreshed: the theme, and the name/avatar in the nav)
-- emits ONE id-only notice on the owner's
-- personal topic `user:<uid>` — the same unversioned topic, receive gate
-- and payload discipline as 0134 (ADR-0030 D2: a notice is
-- {entity, id, op}; the client's targeted RLS-scoped read of its own
-- profile row is the truth, so no theme value ever rides the wire).
--
-- Additive only: one new function and one new trigger. No publication,
-- replica-identity, grant or policy change; 0132's profiles fan-out
-- (display_name / avatar_url on the workspace topics) is untouched.
--
--   profiles UPDATE of those columns (a value actually changed) → entity
--   `user_profile`, id = the profile id, op `update`.
--
-- A2: the payload is exactly jsonb_build_object('entity', …, 'id', …,
-- 'op', …). A3: the send is exception-guarded — the write stands.

create or replace function public.rt_user_broadcast_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.theme is not distinct from old.theme
     and new.display_name is not distinct from old.display_name
     and new.avatar_url is not distinct from old.avatar_url
     and new.username is not distinct from old.username then
    return null;
  end if;

  begin
    perform realtime.send(
      jsonb_build_object('entity', 'user_profile', 'id', new.id, 'op', 'update'),
      'update', 'user:' || new.id, true);
  exception when others then
    null; -- A3: the write stands even when the send fails
  end;

  return null;
end;
$$;

revoke all on function public.rt_user_broadcast_profile()
  from public, anon, authenticated;

drop trigger if exists rt_user_broadcast_profile on public.profiles;
create trigger rt_user_broadcast_profile
  after update of theme, display_name, avatar_url, username on public.profiles
  for each row execute function public.rt_user_broadcast_profile();
