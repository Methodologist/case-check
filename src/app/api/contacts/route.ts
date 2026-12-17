/**
 * GET  /api/contacts: who gets alert emails and shift reports.
 * POST /api/contacts: add someone. Body: {"email", "name"?, "notifyOn"?: "fail"|"review", "reports"?}.
 * As the signed-in user, so row-level security keeps each user to their own list.
 */
import { getSignedIn } from "@/lib/backend/server";
import { CONTACT_COLUMNS, contactInput, toAlertContact } from "@/lib/checks/settings";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see who gets alerts." });
  const { data, error } = await user.db.from("alert_contacts").select(CONTACT_COLUMNS).order("created_at").limit(100);
  if (error) return json(502, { error: "The contacts couldn't be loaded." });
  return json(200, { contacts: (data ?? []).map(toAlertContact) });
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to add a contact." });
  const parsed = contactInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "Give a valid email address." });
  const c = parsed.data;
  const { data, error } = await user.db
    .from("alert_contacts")
    .insert({ email: c.email, name: c.name, notify_on: c.notifyOn, reports: c.reports })
    .select(CONTACT_COLUMNS)
    .single();
  if (error?.code === "23505") return json(409, { error: "That address is already on the list." });
  if (error || !data) return json(502, { error: "The contact couldn't be added. Try again." });
  return json(201, { contact: toAlertContact(data) });
}
