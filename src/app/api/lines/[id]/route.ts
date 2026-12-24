/**
 * PATCH  /api/lines/<id>: change a line's name or PLC profile. Body: {"line", "plc"}, as for POST.
 * DELETE /api/lines/<id>: remove the profile. The line's pallets and checks are not touched.
 * As the signed-in user: someone else's line is not found.
 */
import { getSignedIn } from "@/lib/backend/server";
import { LINE_PROFILE_COLUMNS, lineProfileInput, toLineProfile } from "@/lib/plc/profile";
import { isUuid } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function PATCH(request: Request, ctx: RouteContext<"/api/lines/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such line." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change lines." });
  const parsed = lineProfileInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: parsed.error.issues[0]?.message ?? "The profile isn't valid." });
  const { data, error } = await user.db
    .from("line_profiles")
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(LINE_PROFILE_COLUMNS)
    .maybeSingle();
  if (error?.code === "23505") return json(409, { error: `Another profile is already called "${parsed.data.line}".` });
  if (error) return json(502, { error: "The line couldn't be saved. Try again." });
  if (!data) return json(404, { error: "No such line." });
  return json(200, { line: toLineProfile(data) });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/lines/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such line." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change lines." });
  const { data, error } = await user.db.from("line_profiles").delete().eq("id", id).select("id").maybeSingle();
  if (error) return json(502, { error: "The line couldn't be removed. Try again." });
  if (!data) return json(404, { error: "No such line." });
  return json(200, { removed: id });
}
