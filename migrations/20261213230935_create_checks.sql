-- create checks
-- One row per photo saved from the camera page: what was checked, the verdict, the findings and
-- where its two pictures are kept (the photo as taken, and the photo with what the checks found
-- drawn on it). Only the signed-in owner can read, add or delete their rows.

create table public.checks (
  id           uuid primary key default gen_random_uuid(),
  owner_id     text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at   timestamptz not null default now(),
  -- When the photo was taken, on the phone.
  captured_at  timestamptz not null,
  kind         text not null check (kind in ('case', 'layer', 'pallet')),
  -- Layer number, for layer checks only.
  layer        smallint check (layer between 1 and 50),
  verdict      text not null check (verdict in ('pass', 'review', 'fail')),
  summary      text not null check (length(summary) <= 2000),
  cases_found  smallint not null check (cases_found between 0 and 500),
  -- Finding[] (code, verdict, detail, slot?, area?), as on the results pages.
  findings     jsonb not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array'),
  -- Everything else the checks measured (markers, sharpness, case size, notes, timings).
  details      jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  photo_key    text check (photo_key ~ '^checks/[0-9a-f-]{36}/photo\.jpg$'),
  overlay_key  text check (overlay_key ~ '^checks/[0-9a-f-]{36}/found\.jpg$'),
  photo_width  integer check (photo_width between 1 and 10000),
  photo_height integer check (photo_height between 1 and 10000)
);

create index checks_owner_captured_idx on public.checks (owner_id, captured_at desc);

-- New tables get RLS automatically; state it anyway.
alter table public.checks enable row level security;

create policy "checks_select_own" on public.checks for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "checks_insert_own" on public.checks for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "checks_delete_own" on public.checks for delete
  to authenticated using ((select auth.uid()) = owner_id);

-- Saved checks are never edited, only added or deleted, so there is no update grant or policy.
grant select, insert, delete on public.checks to authenticated;
