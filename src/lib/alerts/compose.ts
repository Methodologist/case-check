/**
 * Alert emails for saved checks, as pure functions: who is told, whether this one is held back
 * because the same pallet had an email a moment ago, and the message itself (with the photo).
 */
import type { CheckKind, Verdict } from "../results/types";
import { stageOf, type Flow } from "../records/types";

/** A second problem on the same pallet within this long is held for the next email and the shift report. */
export const GROUP_WINDOW_MS = 10 * 60 * 1000;

export interface Contact {
  email: string;
  name: string | null;
  notifyOn: "fail" | "review";
}

export interface AlertCheck {
  id: string;
  kind: CheckKind;
  verdict: Verdict;
  capturedAt: string;
  summary: string;
  reasons: string[];
  layer: number | null;
  pallet: { id: string; label: string; flow: Flow } | null;
}

export interface SentAlert {
  createdAt: string;
  status: "sent" | "grouped" | "none" | "failed";
  checkId: string | null;
}

/** Everyone for a failure; for a check to review, only those who asked for reviews too. */
export function recipientsFor(verdict: Verdict, contacts: Contact[]): string[] {
  if (verdict === "pass") return [];
  return contacts.filter((c) => verdict === "fail" || c.notifyOn === "review").map((c) => c.email);
}

export type Decision = { status: "skip" } | { status: "none" } | { status: "grouped"; recipients: string[] } | { status: "send"; recipients: string[] };

/**
 * What to do with a newly saved check. `recent` is this pallet's alerts in the last
 * GROUP_WINDOW_MS (any order). Passes are not alerts at all; with no one to tell it is logged as
 * "none"; a pallet that was emailed inside the window is held ("grouped").
 */
export function decide(check: AlertCheck, contacts: Contact[], recent: SentAlert[], now: number): Decision {
  if (check.verdict === "pass") return { status: "skip" };
  const recipients = recipientsFor(check.verdict, contacts);
  if (!recipients.length) return { status: "none" };
  const emailedLately = check.pallet && recent.some((a) => a.status === "sent" && now - Date.parse(a.createdAt) < GROUP_WINDOW_MS);
  return emailedLately ? { status: "grouped", recipients } : { status: "send", recipients };
}

const where = (c: AlertCheck) =>
  [c.pallet ? `pallet ${c.pallet.label}` : null, c.layer !== null ? `layer ${c.layer}` : null].filter(Boolean).join(", ");

export interface Email {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The email for one check, listing any problems held back on the same pallet since the last email. */
export function composeEmail(check: AlertCheck, held: AlertCheck[], siteUrl: string, timeZone = "UTC"): Email {
  const verdict = check.verdict === "fail" ? "Failed" : "Needs a look";
  const stage = stageOf(check.kind, check.pallet?.flow ?? null);
  const place = where(check);
  const subject = `${verdict}: ${stage}${place ? `, ${place}` : ""}`;
  const at = new Date(check.capturedAt).toLocaleString("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" });
  const link = `${siteUrl}/checks/${check.id}`;
  const palletLink = check.pallet ? `${siteUrl}/pallets/${check.pallet.id}` : null;
  const reasons = check.reasons.length ? check.reasons : [check.summary];
  const heldLines = held.map((h) => `${stageOf(h.kind, h.pallet?.flow ?? null)}${h.layer !== null ? ` (layer ${h.layer})` : ""}: ${h.reasons[0] ?? h.summary}`);

  const text = [
    `${verdict}: ${stage}${place ? ` on ${place}` : ""}, ${at} ${timeZone === "UTC" ? "UTC" : ""}`.trim(),
    "",
    ...reasons.map((r) => `- ${r}`),
    "",
    ...(heldLines.length ? [`Also on this pallet since the last email (${heldLines.length}):`, ...heldLines.map((l) => `- ${l}`), ""] : []),
    `The check: ${link}`,
    ...(palletLink ? [`The pallet: ${palletLink}`] : []),
    "",
    "The photo is attached, with what was found marked on it.",
    "Sent by the case check prototype. Change who gets these on the settings page.",
  ].join("\n");

  const li = (s: string) => `<li>${escapeHtml(s)}</li>`;
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<p style="font-size:18px;margin:0 0 8px"><strong>${escapeHtml(verdict)}</strong>: ${escapeHtml(stage)}${place ? ` on ${escapeHtml(place)}` : ""}</p>
<p style="color:#555;margin:0 0 12px">${escapeHtml(at)}${timeZone === "UTC" ? " UTC" : ""}</p>
<ul>${reasons.map(li).join("")}</ul>
${heldLines.length ? `<p>Also on this pallet since the last email (${heldLines.length}):</p><ul>${heldLines.map(li).join("")}</ul>` : ""}
<p><a href="${escapeHtml(link)}">Open the check</a>${palletLink ? ` · <a href="${escapeHtml(palletLink)}">Open the pallet</a>` : ""}</p>
<p style="color:#777;font-size:12px">The photo is attached, with what was found marked on it. Sent by the case check prototype; change who gets these on the settings page.</p>
</body></html>`;
  return { subject, text, html };
}

/** A header value with line breaks removed, so typed text can't add headers. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** RFC 2047 encoded-word: any subject survives, whatever its characters. */
const encodeHeader = (s: string) => `=?UTF-8?B?${Buffer.from(oneLine(s), "utf8").toString("base64")}?=`;

const base64Lines = (bytes: Uint8Array | string) =>
  (Buffer.from(bytes).toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");

export interface Attachment {
  filename: string;
  bytes: Uint8Array;
}

/**
 * The whole message as MIME (multipart/mixed: text and HTML alternatives, then the photo), for
 * SES's raw send. `boundary` is a parameter so tests are repeatable.
 */
export function mimeMessage(
  m: { from: string; to: string[]; email: Email; attachment?: Attachment | null },
  boundary = `cc-${crypto.randomUUID()}`,
): string {
  const alt = `${boundary}-alt`;
  const lines = [
    `From: ${oneLine(m.from)}`,
    `To: ${m.to.map(oneLine).join(", ")}`,
    `Subject: ${encodeHeader(m.email.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    `--${alt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(m.email.text),
    `--${alt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(m.email.html),
    `--${alt}--`,
  ];
  if (m.attachment) {
    const name = oneLine(m.attachment.filename).replace(/[^A-Za-z0-9._-]/g, "_");
    lines.push(
      `--${boundary}`,
      `Content-Type: image/jpeg; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      base64Lines(m.attachment.bytes),
    );
  }
  lines.push(`--${boundary}--`, "");
  return lines.join("\r\n");
}
