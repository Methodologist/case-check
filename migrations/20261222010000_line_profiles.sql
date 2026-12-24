-- line profiles
-- A line is the reusable name its pallets share ("Line A" for "Line A-1222-0915"). Each line can have
-- one profile describing the PLC it would hand results to: protocol, address and the tag map for the
-- trigger / result handshake. In this prototype the PLC is simulated on the line screen; a bridge
-- program could read the same profile with an access key. Private to its owner, like `pallets`.

create table public.line_profiles (
  id          uuid primary key default gen_random_uuid(),
  owner_id    text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  line        text not null check (length(btrim(line)) between 1 and 60),
  -- The profile itself (lib/plc/profile.ts checks its shape); kept small.
  plc         jsonb not null check (jsonb_typeof(plc) = 'object' and length(plc::text) <= 4000)
);

-- One profile per line name, whatever its case ("line a" is "Line A").
create unique index line_profiles_owner_line_idx on public.line_profiles (owner_id, lower(btrim(line)));

alter table public.line_profiles enable row level security;

create policy "line_profiles_select_own" on public.line_profiles for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "line_profiles_insert_own" on public.line_profiles for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "line_profiles_update_own" on public.line_profiles for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "line_profiles_delete_own" on public.line_profiles for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, delete on public.line_profiles to authenticated;
grant insert (line, plc) on public.line_profiles to authenticated;
grant update (line, plc, updated_at) on public.line_profiles to authenticated;
