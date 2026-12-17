-- pallets, alerts and access keys
-- Pallets that checks belong to (built at the end of a line, or broken down at the start of one),
-- who gets alert emails, a log of the alerts sent, and the keys that let an assistant or another
-- system read the checks. Each table is private to its owner, like `checks`.

create table public.pallets (
  id             uuid primary key default gen_random_uuid(),
  owner_id       text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at     timestamptz not null default now(),
  label          text not null check (length(label) between 1 and 60),
  -- 'build': cases stacked onto it; 'breakdown': an incoming pallet picked apart.
  flow           text not null check (flow in ('build', 'breakdown')),
  pattern_id     text check (length(pattern_id) <= 60),
  layers_planned smallint check (layers_planned between 1 and 50),
  notes          text check (length(notes) <= 500),
  closed_at      timestamptz
);

create index pallets_owner_created_idx on public.pallets (owner_id, created_at desc);

alter table public.pallets enable row level security;

create policy "pallets_select_own" on public.pallets for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "pallets_insert_own" on public.pallets for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "pallets_update_own" on public.pallets for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "pallets_delete_own" on public.pallets for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, delete on public.pallets to authenticated;
grant insert (label, flow, pattern_id, layers_planned, notes) on public.pallets to authenticated;
grant update (label, notes, closed_at) on public.pallets to authenticated;

-- A check can belong to a pallet. Deleting the pallet keeps its checks, unattached.
alter table public.checks add column pallet_id uuid references public.pallets(id) on delete set null;
create index checks_pallet_idx on public.checks (pallet_id, captured_at);

-- A check may only be attached to one of its owner's own pallets.
drop policy "checks_insert_own" on public.checks;
create policy "checks_insert_own" on public.checks for insert
  to authenticated with check (
    (select auth.uid()) = owner_id
    and (pallet_id is null or exists (
      select 1 from public.pallets p where p.id = pallet_id and p.owner_id = (select auth.uid())
    ))
  );

-- Who is emailed when a check fails, and who gets the shift reports.
create table public.alert_contacts (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at timestamptz not null default now(),
  email      text not null check (length(email) <= 254 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  name       text check (length(name) <= 80),
  -- 'fail': failures only; 'review': failures and checks a person should look at.
  notify_on  text not null default 'fail' check (notify_on in ('fail', 'review')),
  reports    boolean not null default true,
  unique (owner_id, email)
);

create index alert_contacts_owner_idx on public.alert_contacts (owner_id);

alter table public.alert_contacts enable row level security;

create policy "alert_contacts_select_own" on public.alert_contacts for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "alert_contacts_insert_own" on public.alert_contacts for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "alert_contacts_update_own" on public.alert_contacts for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "alert_contacts_delete_own" on public.alert_contacts for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, delete on public.alert_contacts to authenticated;
grant insert (email, name, notify_on, reports), update (name, notify_on, reports) on public.alert_contacts to authenticated;

-- What was sent, or held back because a similar alert went out a moment before.
create table public.alerts (
  id         uuid primary key default gen_random_uuid(),
  owner_id   text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at timestamptz not null default now(),
  kind       text not null check (kind in ('check', 'report')),
  check_id   uuid references public.checks(id) on delete set null,
  pallet_id  uuid references public.pallets(id) on delete set null,
  subject    text not null check (length(subject) <= 200),
  recipients text[] not null default '{}',
  -- sent; grouped (held back, goes out in the next alert); none (no one to tell); failed.
  status     text not null check (status in ('sent', 'grouped', 'none', 'failed')),
  error      text check (length(error) <= 500)
);

create index alerts_owner_created_idx on public.alerts (owner_id, created_at desc);

alter table public.alerts enable row level security;

create policy "alerts_select_own" on public.alerts for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "alerts_insert_own" on public.alerts for insert
  to authenticated with check ((select auth.uid()) = owner_id);

-- The log is only added to.
grant select, insert on public.alerts to authenticated;

-- Keys for the assistant connector and the read API. Only a SHA-256 hash of each key is kept;
-- the key itself is shown once, when it is made.
create table public.api_keys (
  id           uuid primary key default gen_random_uuid(),
  owner_id     text not null default auth.uid() references auth."user"(id) on delete cascade,
  created_at   timestamptz not null default now(),
  name         text not null check (length(name) between 1 and 60),
  key_hash     text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  -- The first characters of the key, so the owner can tell keys apart.
  prefix       text not null check (length(prefix) between 4 and 16),
  last_used_at timestamptz,
  revoked_at   timestamptz
);

create index api_keys_owner_idx on public.api_keys (owner_id);

alter table public.api_keys enable row level security;

create policy "api_keys_select_own" on public.api_keys for select
  to authenticated using ((select auth.uid()) = owner_id);
create policy "api_keys_insert_own" on public.api_keys for insert
  to authenticated with check ((select auth.uid()) = owner_id);
create policy "api_keys_update_own" on public.api_keys for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
create policy "api_keys_delete_own" on public.api_keys for delete
  to authenticated using ((select auth.uid()) = owner_id);

grant select, delete on public.api_keys to authenticated;
grant insert (name, key_hash, prefix), update (revoked_at) on public.api_keys to authenticated;
