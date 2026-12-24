-- pallet size
-- How many cases wide and deep each layer of a pallet is, as its owner set it. Both or neither: when
-- they are empty the app reads them from the layer photos. The height is layers_planned, which can now
-- be corrected too. Under the existing owner-only policies.

alter table public.pallets
  add column cases_wide smallint check (cases_wide between 1 and 12),
  add column cases_deep smallint check (cases_deep between 1 and 12),
  add constraint pallets_size_whole check ((cases_wide is null) = (cases_deep is null));

grant insert (cases_wide, cases_deep), update (cases_wide, cases_deep, layers_planned) on public.pallets to authenticated;
