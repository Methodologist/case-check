/**
 * POST /api/checks: save one checked photo. Signed-in only. The body is multipart form data:
 *   record  the check as JSON (see savedCheckInput)
 *   photo   the photo as taken, a JPEG shrunk on the phone
 *   found   optional: the photo with what the checks found drawn on it, a JPEG
 * The pictures go to the private photo bucket, then the row goes in as the signed-in user, so the
 * table's row-level security makes them its owner. A failure or review then emails the alert
 * contacts (see lib/alerts); the answer says what happened: {"id", "alert"}.
 */
import { notifyCheck } from "@/lib/alerts/notify";
import { deletePhotos, photosConfigured, putPhoto, thisPhotoSpace } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";
import { siteUrl } from "@/lib/backend/site";
import { isJpeg, MAX_PHOTO_BYTES, photoKeys, savedCheckInput, takenAfterFinish } from "@/lib/checks/saved";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function jpeg(value: FormDataEntryValue | null): Promise<Uint8Array | null | "bad"> {
  if (value === null) return null;
  if (typeof value === "string" || value.size === 0 || value.size > MAX_PHOTO_BYTES) return "bad";
  const bytes = new Uint8Array(await value.arrayBuffer());
  return isJpeg(bytes) ? bytes : "bad";
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to save checks." });
  if (!photosConfigured()) return json(503, { error: "Photo storage isn't set up on this server." });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json(400, { error: "Expected form data." });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("record") ?? ""));
  } catch {
    return json(400, { error: "The check record isn't valid JSON." });
  }
  const parsed = savedCheckInput.safeParse(raw);
  if (!parsed.success) return json(400, { error: "The check record isn't valid.", issues: parsed.error.issues.slice(0, 5) });
  const photo = await jpeg(form.get("photo"));
  const found = await jpeg(form.get("found"));
  if (photo === null || photo === "bad" || found === "bad") {
    return json(400, { error: `Photos must be JPEG files under ${MAX_PHOTO_BYTES / 1e6} MB.` });
  }

  const c = parsed.data;
  // A finished pallet takes no more photos: one taken after it was finished (a save from an earlier photo,
  // or another phone still on it) would land in a session that is done. Asked before anything is stored.
  if (c.palletId) {
    const { data: p, error: palletError } = await user.db.from("pallets").select("label, closed_at").eq("id", c.palletId).maybeSingle();
    if (palletError) return json(502, { error: "The pallet couldn't be checked. Try again." });
    if (!p) return json(404, { error: "That pallet wasn't found. It may have been deleted." });
    const pallet = p as { label: string; closed_at: string | null };
    if (takenAfterFinish(c.capturedAt, pallet.closed_at)) {
      return json(409, { error: `${pallet.label} was finished before this photo was taken, so it wasn't added. Pick the pallet in progress and take it again.` });
    }
  }
  const keys = photoKeys(crypto.randomUUID(), thisPhotoSpace());
  const stored: string[] = [];
  try {
    await putPhoto(keys.photo, photo);
    stored.push(keys.photo);
    if (found) {
      await putPhoto(keys.found, found);
      stored.push(keys.found);
    }
  } catch (e) {
    await deletePhotos(stored).catch(() => undefined);
    console.error("save check: photo upload failed", e);
    return json(502, { error: "The photo couldn't be stored. Try again." });
  }

  const { data, error } = await user.db
    .from("checks")
    .insert({
      captured_at: c.capturedAt,
      kind: c.kind,
      layer: c.layer,
      verdict: c.verdict,
      summary: c.summary,
      cases_found: c.casesFound,
      findings: c.findings,
      details: c.details,
      photo_key: keys.photo,
      overlay_key: found ? keys.found : null,
      photo_width: c.photoWidth,
      photo_height: c.photoHeight,
      pallet_id: c.palletId,
    })
    .select("id")
    .single();
  if (error || !data) {
    await deletePhotos(stored).catch(() => undefined);
    console.error("save check: insert failed", error);
    return json(502, { error: "The check couldn't be saved. Try again." });
  }
  const id = (data as { id: string }).id;
  // Email anyone who should hear about a failure. Done before answering (not after the response)
  // because the host may stop the function once it has answered; it never throws.
  const alert = c.verdict === "pass" ? "skip" : await notifyCheck(user.db, id, siteUrl(request));
  return json(201, { id, alert });
}
