/**
 * DELETE /api/checks/<id>?replacedBy=<new id>: remove a photo that a retake replaced during a guided
 * sequence. Only that: the new check must be saved already, to the same pallet, as the same kind of
 * photo (the same layer, or the same side), so this can't delete anything else. The row goes first,
 * then its pictures.
 *
 * PATCH /api/checks/<id>: put a new damage result on a saved check, after checking its photo again. The
 * body is multipart form data:
 *   record  the damage result as JSON (see recheckInput)
 *   found   optional: the photo with what the checks found drawn on it, a JPEG
 *   picture optional: "damage only" when that picture leaves the alignment out
 * The photo itself never changes. As the signed-in user: someone else's check is not found.
 */
import { deletePhotos, putPhoto, thisPhotoSpace } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";
import { applyRecheck, recheckInput } from "@/lib/checks/recheck";
import { isJpeg, MAX_PHOTO_BYTES, photoKeys, sameStep, type CheckRow, type StepOf } from "@/lib/checks/saved";
import { isUuid } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

type StepRow = StepOf & { id: string };

export async function DELETE(request: Request, ctx: RouteContext<"/api/checks/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such check." });
  const by = new URL(request.url).searchParams.get("replacedBy");
  if (!by || !isUuid(by) || by === id) return json(400, { error: "Only a photo replaced by a retake can be deleted (replacedBy)." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to replace photos." });

  const { data, error: findError } = await user.db.from("checks").select("id, pallet_id, kind, layer, side:details->>side").in("id", [id, by]);
  if (findError) return json(502, { error: "The photos couldn't be loaded. Try again." });
  const rows = (data ?? []) as unknown as StepRow[];
  const old = rows.find((r) => r.id === id), now = rows.find((r) => r.id === by);
  if (!old) return json(404, { error: "No such check." });
  if (!now) return json(409, { error: "The new photo isn't saved, so the old one stays." });
  if (!sameStep(old, now)) return json(409, { error: "The new photo isn't of the same step, so the old one stays." });

  const { data: gone, error } = await user.db.from("checks").delete().eq("id", id).select("photo_key, overlay_key").maybeSingle();
  if (error || !gone) return json(502, { error: "The old photo couldn't be removed. Try again." });
  const g = gone as { photo_key: string | null; overlay_key: string | null };
  const keys = [g.photo_key, g.overlay_key].filter((k): k is string => !!k);
  // Nothing points at them any more; a failure here only leaves unused files.
  await deletePhotos(keys).catch((e) => console.error("replace: photo cleanup failed", e));
  return json(200, { deleted: id, replacedBy: by });
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/checks/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such check." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to check photos again." });

  let raw: unknown;
  let file: FormDataEntryValue | null;
  let damageOnly = false;
  try {
    const form = await request.formData();
    raw = JSON.parse(String(form.get("record") ?? ""));
    file = form.get("found");
    damageOnly = form.get("picture") === "damage only";
  } catch {
    return json(400, { error: "Expected form data with a JSON record." });
  }
  const parsed = recheckInput.safeParse(raw);
  if (!parsed.success) return json(400, { error: "The result isn't valid.", issues: parsed.error.issues.slice(0, 5) });
  let found: Uint8Array | null = null;
  if (file !== null) {
    found = typeof file === "string" || file.size > MAX_PHOTO_BYTES ? null : new Uint8Array(await file.arrayBuffer());
    if (!found || !isJpeg(found)) return json(400, { error: `The picture must be a JPEG file under ${MAX_PHOTO_BYTES / 1e6} MB.` });
  }

  const { data, error: findError } = await user.db.from("checks").select("verdict, summary, findings, details, overlay_key").eq("id", id).maybeSingle();
  if (findError) return json(502, { error: "The check couldn't be loaded. Try again." });
  if (!data) return json(404, { error: "No such check." });
  const saved = data as unknown as Pick<CheckRow, "verdict" | "summary" | "findings" | "details" | "overlay_key">;
  const next = applyRecheck(saved, parsed.data, new Date().toISOString(), found !== null, !damageOnly);
  if (!next) return json(409, { error: "The cases found don't match the saved ones." });

  // A new picture gets a new name, so the row never points at a half-replaced one.
  const key = found ? photoKeys(crypto.randomUUID(), thisPhotoSpace()).found : null;
  if (key && found) {
    try {
      await putPhoto(key, found);
    } catch (e) {
      console.error("re-check: picture upload failed", e);
      return json(502, { error: "The picture couldn't be stored. Try again." });
    }
  }
  const { data: changed, error } = await user.db
    .from("checks")
    .update({ ...next, ...(key ? { overlay_key: key } : {}) })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error || !changed) {
    if (key) await deletePhotos([key]).catch(() => undefined);
    console.error("re-check: update failed", error);
    return json(502, { error: "The new result couldn't be saved. Try again." });
  }
  // The picture it replaces: nothing points at it now, so a failure here only leaves an unused file.
  if (key && saved.overlay_key) await deletePhotos([saved.overlay_key]).catch((e) => console.error("re-check: old picture not deleted", e));
  return json(200, { id, verdict: next.verdict, before: saved.verdict });
}
