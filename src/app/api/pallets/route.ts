/**
 * GET  /api/pallets: the signed-in user's pallets, newest first, up to 1,000 (the camera page groups them
 *      into saved pallets and their sessions).
 * POST /api/pallets: start a pallet, built or broken down. Body: JSON, see newPalletInput.
 * Both act as the signed-in user, so row-level security keeps each user to their own pallets.
 */
import { getSignedIn } from "@/lib/backend/server";
import { newPalletInput, savedKey } from "@/lib/checks/pallets";
import { PALLET_COLUMNS, type PalletRow, toLinePallet } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see pallets." });
  const { data, error } = await user.db.from("pallets").select(PALLET_COLUMNS).order("created_at", { ascending: false }).limit(1000);
  if (error) return json(502, { error: "The pallets couldn't be loaded." });
  return json(200, { pallets: ((data ?? []) as unknown as PalletRow[]).map(toLinePallet) });
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to start a pallet." });
  const parsed = newPalletInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "The pallet isn't valid.", issues: parsed.error.issues.slice(0, 5) });
  const p = parsed.data;
  let sessionId: string | null = null;
  if (p.continues) {
    const { data: before, error: findError } = await user.db.from("pallets").select("id, session_id").eq("id", p.continues).maybeSingle();
    if (findError) return json(502, { error: "The pallet couldn't be started. Try again." });
    if (!before) return json(400, { error: "The pallet to carry on from isn't there any more." });
    const b = before as { id: string; session_id: string | null };
    sessionId = b.session_id ?? b.id;
  }
  // A new session of a saved pallet keeps the cases' size set on it before: the same kind of pallet, the same cases.
  const { data: sized } = await user.db
    .from("pallets")
    .select("label, flow, case_length_mm, case_width_mm, case_height_mm")
    .not("case_length_mm", "is", null)
    .order("created_at", { ascending: false })
    .limit(1000);
  const same = ((sized ?? []) as { label: string; flow: typeof p.flow; case_length_mm: number; case_width_mm: number; case_height_mm: number }[]).find(
    (k) => savedKey(k) === savedKey(p),
  );
  const caseSize = same ? { case_length_mm: same.case_length_mm, case_width_mm: same.case_width_mm, case_height_mm: same.case_height_mm } : {};
  const { data, error } = await user.db
    .from("pallets")
    .insert({ label: p.label, flow: p.flow, layers_planned: p.layersPlanned, cases_wide: p.size?.wide ?? null, cases_deep: p.size?.deep ?? null, ...caseSize, pattern_id: p.patternId, notes: p.notes, session_id: sessionId })
    .select(PALLET_COLUMNS)
    .single();
  if (error || !data) {
    console.error("start pallet failed", error);
    return json(502, { error: "The pallet couldn't be started. Try again." });
  }
  return json(201, { pallet: toLinePallet(data as unknown as PalletRow) });
}
