-- 0086: the profile picture's source of truth is Supabase Auth's user
-- metadata; profiles.avatar_url becomes a trigger-maintained mirror.
--
-- Why a mirror at all: profiles is the table peers can read under RLS —
-- auth.users is not readable by the app. Why metadata as the source: OAuth
-- sign-ins (Google `picture`, GitHub `avatar_url`) already land their image
-- there, so provider users have a picture with no extra work and email
-- users share the same field. Precedence (first non-empty https URL):
--   custom_avatar_url  — an upload from the profile page; OAuth re-syncs
--                        overwrite `avatar_url`/`picture` on every login, so
--                        an upload needs its own key to survive them
--   avatar_url         — provider image (GitHub, Google, …)
--   picture            — provider image (OIDC-style)
-- Removing an upload (custom_avatar_url null) falls back to the provider's
-- image, or to none.

create or replace function public.auth_avatar_url(meta jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select (
    select v
    from unnest(array[
      meta ->> 'custom_avatar_url',
      meta ->> 'avatar_url',
      meta ->> 'picture'
    ]) with ordinality as t(v, ord)
    where v like 'https://%'
    order by ord
    limit 1
  );
$$;

-- New users: mirror the image at creation (display name also accepts the
-- `full_name` key some providers use instead of `name`).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'name', ''),
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      split_part(new.email, '@', 1)
    ),
    public.auth_avatar_url(new.raw_user_meta_data)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Existing users: keep every picture that is already set. Uploads move into
-- metadata under custom_avatar_url (so the mirror below never erases them);
-- profiles without one pick up a provider image if the metadata has it.
update auth.users u
set raw_user_meta_data =
  coalesce(u.raw_user_meta_data, '{}'::jsonb)
  || jsonb_build_object('custom_avatar_url', p.avatar_url)
from public.profiles p
where p.id = u.id
  and p.avatar_url like 'https://%'
  and coalesce(u.raw_user_meta_data ->> 'custom_avatar_url', '') = '';

update public.profiles p
set avatar_url = public.auth_avatar_url(u.raw_user_meta_data)
from auth.users u
where u.id = p.id
  and p.avatar_url is null
  and public.auth_avatar_url(u.raw_user_meta_data) is not null;

-- Later metadata changes (a profile upload/removal, or an OAuth login that
-- refreshes the provider image) keep the mirror current. Fires only when the
-- metadata actually changed — GoTrue rewrites auth.users on every sign-in.
create or replace function public.sync_profile_avatar()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.profiles
  set avatar_url = public.auth_avatar_url(new.raw_user_meta_data)
  where id = new.id
    and avatar_url is distinct from public.auth_avatar_url(new.raw_user_meta_data);
  return new;
end;
$$;

create trigger on_auth_user_metadata_changed
  after update of raw_user_meta_data on auth.users
  for each row
  when (old.raw_user_meta_data is distinct from new.raw_user_meta_data)
  execute function public.sync_profile_avatar();
