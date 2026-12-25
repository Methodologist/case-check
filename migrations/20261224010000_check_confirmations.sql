-- check confirmations
-- After looking at a check's photo, the owner can say whether each part of its result was right: the
-- alignment (gaps, turned and shifted cases) and the damage check. That is what the accuracy report
-- counts, so it measures the checks on real cases and not only on test photos.
--
-- Shape: {"at": "<ISO time>", "parts": {"alignment": {"answer": "right" | "wrong", "verdict": "pass" |
-- "review" | "fail"}, "damage": {...}}}. The verdict is the part's result when it was confirmed, so a
-- later re-check that changes the result shows the answer as out of date instead of counting it.
-- Null means nobody has said. Written by lib/checks/confirm.ts; under the existing owner-only update
-- policy, and only this column.

alter table public.checks
  add column confirmed jsonb check (confirmed is null or jsonb_typeof(confirmed) = 'object');

grant update (confirmed) on public.checks to authenticated;
