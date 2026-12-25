-- case size
-- The size of the cases a pallet is made of, in whole millimetres, as each case sits on the pallet: length
-- across the front, width front to back, height top to bottom. All three or none. The 3D view takes the
-- cases' real shape from it; vision still finds where each case is, which way it is turned and which are
-- missing. Set on every session of the same saved pallet, like its size. Under the existing owner-only policies.

alter table public.pallets
  add column case_length_mm smallint check (case_length_mm between 20 and 3000),
  add column case_width_mm smallint check (case_width_mm between 20 and 3000),
  add column case_height_mm smallint check (case_height_mm between 20 and 3000),
  add constraint pallets_case_size_whole check (
    (case_length_mm is null) = (case_width_mm is null) and (case_length_mm is null) = (case_height_mm is null)
  );

grant insert (case_length_mm, case_width_mm, case_height_mm), update (case_length_mm, case_width_mm, case_height_mm)
  on public.pallets to authenticated;
