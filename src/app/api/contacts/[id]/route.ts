/**
 * PATCH  /api/contacts/<id>: change what someone is sent. Body: any of {"name", "notifyOn", "reports"}.
 * DELETE /api/contacts/<id>: take them off the list.
 * As the signed-in user: someone else's contact is not found.
 */
import { getSignedIn } from "@/lib/backend/server";
import { CONTACT_COLUMNS, contactUpdate, toAlertContact } from "@/lib/checks/settings";
import { isUuid } from "@/lib/records/db-source";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function PATCH(request: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such contact." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change contacts." });
  const parsed = contactUpdate.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "Nothing valid to change." });
  const u = parsed.data;
  const { data, error } = await user.db
    .from("alert_contacts")
    .update({
      ...(u.name !== undefined ? { name: u.name } : {}),
      ...(u.notifyOn !== undefined ? { notify_on: u.notifyOn } : {}),
      ...(u.reports !== undefined ? { reports: u.reports } : {}),
    })
    .eq("id", id)
    .select(CONTACT_COLUMNS)
    .maybeSingle();
  if (error) return json(502, { error: "The contact couldn't be changed. Try again." });
  if (!data) return json(404, { error: "No such contact." });
  return json(200, { contact: toAlertContact(data) });
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/contacts/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return json(404, { error: "No such contact." });
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to change contacts." });
  const { data, error } = await user.db.from("alert_contacts").delete().eq("id", id).select("id").maybeSingle();
  if (error) return json(502, { error: "The contact couldn't be removed. Try again." });
  if (!data) return json(404, { error: "No such contact." });
  return json(200, { removed: id });
}
