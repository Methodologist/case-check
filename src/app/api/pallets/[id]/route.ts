/**
 * PATCH /api/pallets/<id>: finish a pallet ({"closed": true}) or reopen it ({"closed": false}).
 * As the signed-in user: someone else's pallet is not found.
 */
import { getSignedIn } from "@/lib/backend/server";
import { palletUpdate } from "@/lib/checks/pallets";
import { isUuid, PALLET_COLUMNS, type PalletRow, toLinePallet } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function PATCH(request: Request, ctx: RouteContext<"/api/pallets/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such pallet." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change pallets." });
  const parsed = palletUpdate.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: 'Send {"closed": true} or {"closed": false}.' });
  const { data, error } = await user.db
    .from("pallets")
    .update({ closed_at: parsed.data.closed ? new Date().toISOString() : null })
    .eq("id", id)
    .select(PALLET_COLUMNS)
    .maybeSingle();
  if (error) return json(502, { error: "The pallet couldn't be changed. Try again." });
  if (!data) return json(404, { error: "No such pallet." });
  return json(200, { pallet: toLinePallet(data as unknown as PalletRow) });
}
