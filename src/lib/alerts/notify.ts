/**
 * After a check is saved: decide whether anyone is emailed, send it, and log what happened in the
 * `alerts` table. Runs as the signed-in user, so row-level security keeps it to their own
 * contacts, checks and log. Never throws: a failed email must not fail the save.
 */
import type { BackendClient } from "@aws-amplifygen3/backend-client-js";
import { getPhoto } from "@/lib/backend/photos";
import { dbSource } from "@/lib/records/db-source";
import type { LineCheck, LinePallet } from "@/lib/records/types";
import { composeEmail, decide, GROUP_WINDOW_MS, mimeMessage, type AlertCheck, type Contact, type SentAlert } from "./compose";
import { alertSender, sendRawEmail } from "./send";

const toAlertCheck = (c: LineCheck, pallet: LinePallet | null): AlertCheck => ({
  id: c.id,
  kind: c.kind,
  verdict: c.verdict,
  capturedAt: c.capturedAt,
  summary: c.summary,
  reasons: c.findings.map((f) => f.detail),
  layer: c.layer,
  pallet: pallet ? { id: pallet.id, label: pallet.label, flow: pallet.flow } : null,
});

export async function notifyCheck(db: BackendClient, checkId: string, siteUrl: string): Promise<string> {
  try {
    const source = dbSource(db);
    const check = await source.getCheck(checkId);
    if (!check || check.verdict === "pass") return "skip";
    const pallet = check.palletId ? await source.getPallet(check.palletId) : null;
    const alertCheck = toAlertCheck(check, pallet);

    const { data: contactRows } = await db.from("alert_contacts").select("email, name, notify_on");
    const contacts: Contact[] = ((contactRows ?? []) as { email: string; name: string | null; notify_on: string }[]).map((r) => ({
      email: r.email,
      name: r.name,
      notifyOn: r.notify_on === "review" ? "review" : "fail",
    }));

    const now = Date.now();
    let recent: SentAlert[] = [];
    if (pallet) {
      const { data } = await db
        .from("alerts")
        .select("created_at, status, check_id")
        .eq("pallet_id", pallet.id)
        .gte("created_at", new Date(now - GROUP_WINDOW_MS).toISOString());
      recent = ((data ?? []) as { created_at: string; status: SentAlert["status"]; check_id: string | null }[]).map((r) => ({
        createdAt: r.created_at,
        status: r.status,
        checkId: r.check_id,
      }));
    }

    const decision = decide(alertCheck, contacts, recent, now);
    if (decision.status === "skip") return "skip";
    const subject = composeEmail(alertCheck, [], siteUrl).subject;
    const log = (status: SentAlert["status"], recipients: string[], error: string | null = null) =>
      db.from("alerts").insert({ kind: "check", check_id: check.id, pallet_id: pallet?.id ?? null, subject, recipients, status, error: error?.slice(0, 500) ?? null });

    if (decision.status === "none" || decision.status === "grouped") {
      await log(decision.status, decision.status === "grouped" ? decision.recipients : []);
      return decision.status;
    }

    const from = alertSender();
    if (!from) {
      await log("failed", decision.recipients, "Email sending isn't set up on this server (ALERT_FROM_EMAIL).");
      return "failed";
    }

    // Problems held back on this pallet since its last email go into this one.
    const held: AlertCheck[] = [];
    if (pallet) {
      const { data: lastSent } = await db
        .from("alerts")
        .select("created_at")
        .eq("pallet_id", pallet.id)
        .eq("status", "sent")
        .order("created_at", { ascending: false })
        .limit(1);
      const since = (lastSent as { created_at: string }[] | null)?.[0]?.created_at ?? "1970-01-01T00:00:00Z";
      const { data: grouped } = await db.from("alerts").select("check_id").eq("pallet_id", pallet.id).eq("status", "grouped").gt("created_at", since).limit(20);
      for (const g of (grouped ?? []) as { check_id: string | null }[]) {
        const c = g.check_id ? await source.getCheck(g.check_id) : null;
        if (c) held.push(toAlertCheck(c, pallet));
      }
    }

    const { data: keys } = await db.from("checks").select("photo_key, overlay_key").eq("id", check.id).maybeSingle();
    const k = keys as { photo_key: string | null; overlay_key: string | null } | null;
    const pictureKey = k?.overlay_key ?? k?.photo_key ?? null;
    const bytes = pictureKey ? await getPhoto(pictureKey).catch(() => null) : null;

    const email = composeEmail(alertCheck, held, siteUrl);
    try {
      await sendRawEmail(mimeMessage({ from, to: decision.recipients, email, attachment: bytes ? { filename: `check-${check.id}.jpg`, bytes } : null }));
      await log("sent", decision.recipients);
      return "sent";
    } catch (e) {
      const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      console.error("alert email failed", message);
      await log("failed", decision.recipients, message);
      return "failed";
    }
  } catch (e) {
    console.error("alert step failed", e);
    return "error";
  }
}
