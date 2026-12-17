/**
 * DELETE /api/keys/<id>: revoke a key. It stops working at once; the row stays so the list shows
 * when it was revoked. As the signed-in user: someone else's key is not found.
 */
import { getSignedIn } from "@/lib/backend/server";
import { KEY_COLUMNS, toAccessKey } from "@/lib/checks/settings";
import { isUuid } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function DELETE(_request: Request, ctx: RouteContext<"/api/keys/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such key." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to revoke keys." });
  const { data, error } = await user.db
    .from("api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .is("revoked_at", null)
    .select(KEY_COLUMNS)
    .maybeSingle();
  if (error) return json(502, { error: "The key couldn't be revoked. Try again." });
  if (!data) return json(404, { error: "No such key, or it was already revoked." });
  return json(200, { accessKey: toAccessKey(data) });
}
