-- sessions and re-check
-- A session is a run of pallets built or broken down one after another: they share a session_id, which
-- is the id of the first of them. Empty on that first one, and on every pallet made before sessions,
-- each of which is a session of its own. Not a foreign key: deleting the first pallet must not split
-- the rest up. Pallets are only ever read by their owner, so another user's id here does nothing.

alter table public.pallets add column session_id uuid;

grant insert (session_id) on public.pallets to authenticated;

-- A saved photo can be checked again for damage with the current model. Only what a check found can
-- change, and only on the owner's own rows: never the photo, when it was taken, or what it is of. The
-- result before stays in details.rechecks (see lib/checks/recheck.ts).

create policy "checks_update_own" on public.checks for update
  to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

grant update (verdict, summary, findings, details, overlay_key) on public.checks to authenticated;
