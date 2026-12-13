"use server";

import { redirect } from "next/navigation";
import { deletePhotos } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";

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
