-- photo folders
-- Each environment saves its pictures under a folder of its own ("preview/", "production/"; see photoSpace
-- in lib/checks/saved.ts), so a re-check or delete in one never removes a picture the other still shows.
-- The names otherwise end as before, and pictures saved before the folders have none: both are allowed.
-- Only loosens the rule: every row already saved passes it.

alter table public.checks drop constraint checks_photo_key_check;
alter table public.checks drop constraint checks_overlay_key_check;

alter table public.checks add constraint checks_photo_key_check
  check (photo_key ~ '^([A-Za-z0-9-]{1,40}/)?checks/[0-9a-f-]{36}/photo\.jpg$');
alter table public.checks add constraint checks_overlay_key_check
  check (overlay_key ~ '^([A-Za-z0-9-]{1,40}/)?checks/[0-9a-f-]{36}/found\.jpg$');
