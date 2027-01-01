-- 0180: how often Orbit opens a web page for a preview (ADR-0052). Counted in
-- one place, because a Worker runs in many copies that do not know each other.
-- An answer that is still kept is not counted: only pages that are opened.

-- 'site': one count for everybody together.
alter table public.rate_limits
  drop constraint rate_limits_subject_kind_check;
alter table public.rate_limits
  add constraint rate_limits_subject_kind_check
  check (subject_kind in ('person', 'workspace', 'ip_hash', 'connection', 'site'));

insert into public.rate_limits (limit_name, window_kind, subject_kind, entity, max_count) values
  ('link_preview',      'minute', 'person', 'link preview',   60),
  ('link_preview',      'day',    'person', 'link preview', 1000),
  ('link_preview_site', 'day',    'site',   'link preview', 5000);
