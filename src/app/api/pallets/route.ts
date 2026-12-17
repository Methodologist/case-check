/**
 * GET  /api/pallets: the signed-in user's pallets, newest first (the camera page's picker).
 * POST /api/pallets: start a pallet, built or broken down. Body: JSON, see newPalletInput.
 * Both act as the signed-in user, so row-level security keeps each user to their own pallets.
 */
import { getSignedIn } from "@/lib/backend/server";
import { newPalletInput } from "@/lib/checks/pallets";
import { PALLET_COLUMNS, type PalletRow, toLinePallet } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see pallets." });
  const { data, error } = await user.db.from("pallets").select(PALLET_COLUMNS).order("created_at", { ascending: false }).limit(50);
  if (error) return json(502, { error: "The pallets couldn't be loaded." });
  return json(200, { pallets: ((data ?? []) as unknown as PalletRow[]).map(toLinePallet) });
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to start a pallet." });
  const parsed = newPalletInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "The pallet isn't valid.", issues: parsed.error.issues.slice(0, 5) });
  const p = parsed.data;
  const { data, error } = await user.db
    .from("pallets")
    .insert({ label: p.label, flow: p.flow, layers_planned: p.layersPlanned, pattern_id: p.patternId, notes: p.notes })
    .select(PALLET_COLUMNS)
    .single();
  if (error || !data) {
    console.error("start pallet failed", error);
    return json(502, { error: "The pallet couldn't be started. Try again." });
  }
  return json(201, { pallet: toLinePallet(data as unknown as PalletRow) });
}
