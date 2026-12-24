-- archive pallets
-- A pallet can be archived: kept with its checks and photos, but left out of the pallet list, the
-- camera page's picker and the problem map, until it is restored. Only its owner can set it, under
-- the existing update policy.

alter table public.pallets add column archived_at timestamptz;

grant update (archived_at) on public.pallets to authenticated;
