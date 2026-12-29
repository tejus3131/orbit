-- 0172: an email about new blog posts (ADR-0042), named `blog-YYYY-MM-DD`. It
-- is news like a release: whoever turned news off does not get it.
alter table public.news_emails drop constraint news_emails_key_check;
alter table public.news_emails add constraint news_emails_key_check
  check (key ~ '^(release|policy|blog)-[0-9][0-9.-]*$');
