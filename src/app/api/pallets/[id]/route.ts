/**
 * GET    /api/pallets/<id>: which steps of its guided sequence already have a photo ({"checks": StepCheck[]}, newest
 *        first), so the camera page carries on where it left off.
 * PATCH  /api/pallets/<id>: finish or reopen a pallet ({"closed": true|false}), archive or restore it
 *        ({"archived": true|false}), or set its size ({"size": {"layers": 3, "wide": 2, "deep": 2}}), which goes on
 *        every session of the same saved pallet, since they are the same kind of pallet; or its cases' size in whole
 *        millimetres ({"caseSize": {"lengthMm": 286, "widthMm": 152, "heightMm": 222}}, or null to clear it), likewise.
 * DELETE /api/pallets/<id>: delete the pallet for good, with every check saved to it and their photos.
 * As the signed-in user: someone else's pallet is not found.
 */
import { deletePhotos } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";
import { palletUpdate, savedKey } from "@/lib/checks/pallets";
import type { z } from "zod";
import { type CheckRecordRow, isUuid, PALLET_COLUMNS, type PalletRow, toLinePallet } from "@/lib/records/db-source";
import type { Flow } from "@/lib/records/types";
import type { StepCheck } from "@/lib/records/verification";

type PalletUpdate = z.infer<typeof palletUpdate>;

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET(_request: Request, ctx: RouteContext<"/api/pallets/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such pallet." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see pallets." });
  // Row-level security keeps this to the user's own checks: someone else's pallet has none.
  const { data, error } = await user.db
    .from("checks")
    .select("id, captured_at, kind, layer, verdict, details")
    .eq("pallet_id", id)
    .order("captured_at", { ascending: false })
    .limit(500);
  if (error) return json(502, { error: "The pallet's photos couldn't be loaded." });
  return json(200, { checks: ((data ?? []) as unknown as StepRow[]).map(toStepCheck) });
}

type StepRow = Pick<CheckRecordRow, "id" | "captured_at" | "kind" | "layer" | "verdict" | "details">;

/** Only what says which step a check fills (its side), not the whole result. */
const toStepCheck = (r: StepRow): StepCheck => ({
  id: r.id,
  kind: r.kind,
  layer: r.layer,
  verdict: r.verdict,
  capturedAt: new Date(r.captured_at).toISOString(),
  details: typeof r.details?.side === "string" ? { side: r.details.side } : {},
});

export async function PATCH(request: Request, ctx: RouteContext<"/api/pallets/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such pallet." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change pallets." });
  const parsed = palletUpdate.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json(400, {
      error: 'Send {"closed": true|false}, {"archived": true|false}, {"size": {"layers": 1-50, "wide": 1-12, "deep": 1-12}} and/or {"caseSize": {"lengthMm", "widthMm", "heightMm"}} in whole millimetres, 20-3000, or null.',
    });
  }
  const { size, caseSize } = parsed.data;
  if (size || caseSize !== undefined) {
    const { data: rows, error: listError } = await user.db.from("pallets").select("id, label, flow").order("created_at", { ascending: false }).limit(5000);
    if (listError) return json(502, { error: "The size couldn't be saved. Try again." });
    const all = (rows ?? []) as { id: string; label: string; flow: Flow }[];
    const mine = all.find((p) => p.id === id);
    if (!mine) return json(404, { error: "No such pallet." });
    const ids = all.filter((p) => savedKey(p) === savedKey(mine)).map((p) => p.id);
    // In lots, so a pallet with many sessions doesn't make too long a request.
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await user.db.from("pallets").update(sizeColumns(size, caseSize)).in("id", ids.slice(i, i + 100));
      if (error) return json(502, { error: "The size couldn't be saved on every session. Try again." });
    }
    if (parsed.data.closed === undefined && parsed.data.archived === undefined) return json(200, { size, caseSize, sessions: ids.length });
  }
  const now = new Date().toISOString();
  const change: { closed_at?: string | null; archived_at?: string | null } = {};
  if (parsed.data.closed !== undefined) change.closed_at = parsed.data.closed ? now : null;
  if (parsed.data.archived !== undefined) change.archived_at = parsed.data.archived ? now : null;
  const { data, error } = await user.db.from("pallets").update(change).eq("id", id).select(PALLET_COLUMNS).maybeSingle();
  if (error) return json(502, { error: "The pallet couldn't be changed. Try again." });
  if (!data) return json(404, { error: "No such pallet." });
  return json(200, { pallet: toLinePallet(data as unknown as PalletRow) });
}

/** The columns a size and a case size set; a case size of null clears it. */
function sizeColumns(size: PalletUpdate["size"], caseSize: PalletUpdate["caseSize"]) {
  return {
    ...(size ? { cases_wide: size.wide, cases_deep: size.deep, layers_planned: size.layers } : {}),
    ...(caseSize !== undefined
      ? { case_length_mm: caseSize?.lengthMm ?? null, case_width_mm: caseSize?.widthMm ?? null, case_height_mm: caseSize?.heightMm ?? null }
      : {}),
  };
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/pallets/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such pallet." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to delete pallets." });

  const { data: pallet, error: findError } = await user.db.from("pallets").select("id").eq("id", id).maybeSingle();
  if (findError) return json(502, { error: "The pallet couldn't be deleted. Try again." });
  if (!pallet) return json(404, { error: "No such pallet." });

  // The rows go first, so no check is ever left pointing at a photo that is gone.
  const { data: checks, error: checksError } = await user.db
    .from("checks")
    .delete()
    .eq("pallet_id", id)
    .select("photo_key, overlay_key");
  if (checksError) return json(502, { error: "The pallet's checks couldn't be deleted. Nothing was removed; try again." });
  const { error: palletError } = await user.db.from("pallets").delete().eq("id", id);
  if (palletError) return json(502, { error: "The checks were deleted but the pallet wasn't. Try again to finish." });

  const keys = ((checks ?? []) as { photo_key: string | null; overlay_key: string | null }[]).flatMap((c) =>
    [c.photo_key, c.overlay_key].filter((k): k is string => !!k),
  );
  // Photos are private and nothing points at them any more; a failure here only leaves unused files.
  for (let i = 0; i < keys.length; i += 1000) {
    await deletePhotos(keys.slice(i, i + 1000)).catch((e) => console.error("delete pallet: photo cleanup failed", e));
  }
  return json(200, { deleted: { checks: checks?.length ?? 0, photos: keys.length } });
}
