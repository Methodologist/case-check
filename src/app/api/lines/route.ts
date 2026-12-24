/**
 * GET  /api/lines: the signed-in user's line profiles (the PLC each line hands results to).
 * POST /api/lines: add one. Body: {"line": "Line A", "plc": <profile, see lib/plc/profile.ts>}.
 * As the signed-in user, so row-level security keeps each user to their own lines.
 */
import { getSignedIn } from "@/lib/backend/server";
import { LINE_PROFILE_COLUMNS, type LineProfile, lineProfileInput, toLineProfile } from "@/lib/plc/profile";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see your lines." });
  const { data, error } = await user.db.from("line_profiles").select(LINE_PROFILE_COLUMNS).order("line").limit(100);
  if (error) return json(502, { error: "The lines couldn't be loaded." });
  return json(200, { lines: (data ?? []).map(toLineProfile).filter((l): l is LineProfile => l !== null) });
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to add a line." });
  const parsed = lineProfileInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: parsed.error.issues[0]?.message ?? "The profile isn't valid." });
  const { data, error } = await user.db.from("line_profiles").insert(parsed.data).select(LINE_PROFILE_COLUMNS).single();
  if (error?.code === "23505") return json(409, { error: `"${parsed.data.line}" already has a profile. Change that one instead.` });
  if (error || !data) return json(502, { error: "The line couldn't be saved. Try again." });
  return json(201, { line: toLineProfile(data) });
}
