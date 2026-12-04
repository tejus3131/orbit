-- 0116: the sign-in screen offers a passkey and an email link to every
-- visitor (#223). The screen starts the same flow whatever address is
-- typed, so the pre-sign-in email-status RPC (0005, 0010) has no caller
-- left — drop it. The passkey flag the post-sign-in prompt reads stays
-- as it is: synced by the 0010 trigger.

drop function if exists public.auth_check_email(text);
