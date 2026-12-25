"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deletePhotos } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";
import { confirmedOf, partsOf, PARTS, withAnswer, type Answer, type Part } from "@/lib/checks/confirm";
import type { Verdict } from "@/lib/results/types";

/**
 * Saves the owner's answer for one part of a check's result (null takes it back). The part's current
 * result is read from the row, never taken from the browser, so an answer always matches what was shown
 * unless a re-check changed it in between.
 */
export async function confirmPart(id: string, part: Part, answer: Answer | null) {
  if (!PARTS.includes(part) || (answer !== null && answer !== "right" && answer !== "wrong")) throw new Error("Unknown answer.");
  const user = await getSignedIn();
  if (!user) redirect(`/login?next=/checks/${id}`);
  const { data, error } = await user.db.from("checks").select("verdict, checks:details->checks, confirmed").eq("id", id).maybeSingle();
  if (error) throw new Error(`The check couldn't be read: ${error.message}`);
  if (!data) redirect("/checks");
  const row = data as { verdict: Verdict; checks: unknown; confirmed: unknown };
  const parts = partsOf(row.checks, row.verdict);
  if (!parts.some((p) => p.part === part)) throw new Error("This check has no such part.");
  const next = withAnswer(confirmedOf(row.confirmed), parts, part, answer, new Date().toISOString());
  const { error: saveError } = await user.db.from("checks").update({ confirmed: next }).eq("id", id);
  if (saveError) throw new Error(`The answer couldn't be saved: ${saveError.message}`);
  revalidatePath(`/checks/${id}`);
}

/** Deletes a saved check (row-level security limits it to the owner's own) and then its photos. */
export async function deleteCheck(id: string) {
  const user = await getSignedIn();
  if (!user) redirect(`/login?next=/checks/${id}`);
  const { data, error } = await user.db.from("checks").delete().eq("id", id).select("photo_key, overlay_key");
  if (error) throw new Error(`The check couldn't be deleted: ${error.message}`);
  const keys = ((data ?? []) as { photo_key: string | null; overlay_key: string | null }[])
    .flatMap((r) => [r.photo_key, r.overlay_key])
    .filter((k): k is string => !!k);
  await deletePhotos(keys);
  redirect("/checks");
}
