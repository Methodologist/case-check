/**
 * Loads a shift report for whoever is reading (a signed-in user or an access key's owner) and
 * emails it. With a key the client is the service role, so every direct query filters on the
 * owner itself.
 */
import { alertSender, sendRawEmail } from "@/lib/alerts/send";
import { mimeMessage } from "@/lib/alerts/compose";
import type { Reader } from "@/lib/backend/reader";
import { buildShiftReport, renderShiftReport, type AlertTally, type ShiftReport } from "./shift";

export async function loadShiftReport(reader: Reader, window: { from: string; to: string }): Promise<ShiftReport> {
  let alertsQuery = reader.db.from("alerts").select("status").eq("kind", "check").gte("created_at", window.from).lt("created_at", window.to);
  if (reader.ownerId) alertsQuery = alertsQuery.eq("owner_id", reader.ownerId);
  const [checks, pallets, alerts] = await Promise.all([
    reader.source.listChecks({ from: window.from, to: window.to }),
    reader.source.listPallets(),
    alertsQuery,
  ]);
  const tally: AlertTally = { sent: 0, grouped: 0, failed: 0 };
  for (const a of (alerts.data ?? []) as { status: string }[]) {
    if (a.status === "sent" || a.status === "grouped" || a.status === "failed") tally[a.status]++;
  }
  return buildShiftReport(checks, pallets, window, { alerts: alerts.error ? null : tally });
}

export type SendResult = { status: "sent" | "none" | "failed"; recipients: string[]; error?: string };

/** Email the report to every contact with reports on, and log it. */
export async function sendShiftReport(reader: Reader, report: ShiftReport, siteUrl: string, timeZone = "UTC"): Promise<SendResult> {
  let contactsQuery = reader.db.from("alert_contacts").select("email").eq("reports", true);
  if (reader.ownerId) contactsQuery = contactsQuery.eq("owner_id", reader.ownerId);
  const { data } = await contactsQuery;
  const recipients = ((data ?? []) as { email: string }[]).map((c) => c.email);
  const email = renderShiftReport(report, siteUrl, timeZone);

  let result: SendResult;
  const from = alertSender();
  if (!recipients.length) result = { status: "none", recipients };
  else if (!from) result = { status: "failed", recipients, error: "Email sending isn't set up on this server (ALERT_FROM_EMAIL)." };
  else {
    try {
      await sendRawEmail(mimeMessage({ from, to: recipients, email }));
      result = { status: "sent", recipients };
    } catch (e) {
      result = { status: "failed", recipients, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) };
    }
  }
  await reader.db.from("alerts").insert({
    ...(reader.ownerId ? { owner_id: reader.ownerId } : {}),
    kind: "report",
    subject: email.subject.slice(0, 200),
    recipients,
    status: result.status,
    error: result.error?.slice(0, 500) ?? null,
  });
  return result;
}
