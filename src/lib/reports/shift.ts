/**
 * The shift report: a fixed template over one time window. Counts by stage, the most common
 * reasons, each pallet touched, and every failure with its reason, so the next shift and quality
 * see the same numbers. Pure: built from records, rendered as text and HTML for email and page.
 */
import { FINDING_LABELS } from "../results/judge";
import { summarize } from "../results/summary";
import type { FindingCode, Verdict } from "../results/types";
import { stageOf, stageOrder, type Flow, type LineCheck, type LinePallet } from "../records/types";

export interface AlertTally {
  sent: number;
  grouped: number;
  failed: number;
}

export interface ShiftReport {
  from: string;
  to: string;
  total: number;
  pass: number;
  review: number;
  fail: number;
  /** Share passed outright, 0..1, or null with no checks. */
  passRate: number | null;
  byStage: { stage: string; checks: number; fail: number; review: number }[];
  topReasons: { code: FindingCode; label: string; count: number }[];
  pallets: { id: string; label: string; flow: Flow; checks: number; fail: number; review: number; finished: boolean }[];
  /** Failures in time order, each with its first reason. At most `maxProblems`. */
  problems: { id: string; capturedAt: string; stage: string; verdict: Verdict; pallet: string | null; layer: number | null; reason: string }[];
  moreProblems: number;
  alerts: AlertTally | null;
}

export function buildShiftReport(
  checks: LineCheck[],
  pallets: LinePallet[],
  window: { from: string; to: string },
  opts: { alerts?: AlertTally | null; maxProblems?: number } = {},
): ShiftReport {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const inWindow = checks.filter((c) => {
    const t = Date.parse(c.capturedAt);
    return t >= from && t < to;
  });
  const byId = new Map(pallets.map((p) => [p.id, p]));
  const flowOf = (c: LineCheck) => (c.palletId ? (byId.get(c.palletId)?.flow ?? null) : null);
  const s = summarize(inWindow);

  const stages = new Map<string, { stage: string; order: number; checks: number; fail: number; review: number }>();
  for (const c of inWindow) {
    const flow = flowOf(c);
    const stage = stageOf(c.kind, flow);
    // Building stages first, then breaking down, then checks on no pallet; each in line order.
    const order = (flow === "build" ? 0 : flow === "breakdown" ? 10 : 20) + stageOrder(c.kind, flow);
    const b = stages.get(stage) ?? { stage, order, checks: 0, fail: 0, review: 0 };
    b.checks++;
    if (c.verdict === "fail") b.fail++;
    if (c.verdict === "review") b.review++;
    stages.set(stage, b);
  }

  const touched = new Map<string, LineCheck[]>();
  for (const c of inWindow) if (c.palletId) touched.set(c.palletId, [...(touched.get(c.palletId) ?? []), c]);

  const max = opts.maxProblems ?? 25;
  const failures = inWindow.filter((c) => c.verdict === "fail").toSorted((a, b) => a.capturedAt.localeCompare(b.capturedAt));

  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    total: s.total,
    pass: s.pass,
    review: s.review,
    fail: s.fail,
    passRate: s.passRate,
    byStage: [...stages.values()].toSorted((a, b) => a.order - b.order).map(({ stage, checks, fail, review }) => ({ stage, checks, fail, review })),
    topReasons: s.byReason.slice(0, 5).map((r) => ({ ...r, label: FINDING_LABELS[r.code] ?? r.code })),
    pallets: [...touched]
      .map(([id, cs]) => {
        const p = byId.get(id);
        return {
          id,
          label: p?.label ?? id,
          flow: p?.flow ?? ("build" as Flow),
          checks: cs.length,
          fail: cs.filter((c) => c.verdict === "fail").length,
          review: cs.filter((c) => c.verdict === "review").length,
          finished: !!p?.finishedAt,
        };
      })
      .toSorted((a, b) => b.fail - a.fail || b.review - a.review || a.label.localeCompare(b.label)),
    problems: failures.slice(0, max).map((c) => ({
      id: c.id,
      capturedAt: c.capturedAt,
      stage: stageOf(c.kind, flowOf(c)),
      verdict: c.verdict,
      pallet: c.palletId ? (byId.get(c.palletId)?.label ?? null) : null,
      layer: c.layer,
      reason: c.findings[0]?.detail ?? c.summary,
    })),
    moreProblems: Math.max(0, failures.length - max),
    alerts: opts.alerts ?? null,
  };
}

const pct = (r: number | null) => (r === null ? "n/a" : `${Math.round(r * 100)}%`);
const escapeHtml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The report as an email: subject, plain text and HTML. Times are shown in `timeZone`. */
export function renderShiftReport(r: ShiftReport, siteUrl: string, timeZone = "UTC") {
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone, dateStyle: "medium", timeStyle: "short" });
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone, timeStyle: "short" });
  const tz = timeZone === "UTC" ? " UTC" : "";
  const window = `${fmt(r.from)} to ${fmt(r.to)}${tz}`;
  const subject = `Shift report: ${r.total} checks, ${r.fail} failed, ${r.review} to review`;
  const problemLine = (p: ShiftReport["problems"][number]) =>
    `${time(p.capturedAt)} ${p.stage}${p.pallet ? `, ${p.pallet}` : ""}${p.layer !== null ? ` layer ${p.layer}` : ""}: ${p.reason}`;

  const text = [
    `Shift report, ${window}`,
    "",
    `${r.total} checks: ${r.pass} passed, ${r.review} to review, ${r.fail} failed (pass rate ${pct(r.passRate)}).`,
    ...(r.alerts ? [`Alert emails: ${r.alerts.sent} sent, ${r.alerts.grouped} held into a later email, ${r.alerts.failed} not delivered.`] : []),
    "",
    "By stage:",
    ...(r.byStage.length ? r.byStage.map((s) => `- ${s.stage}: ${s.checks} checks, ${s.fail} failed, ${s.review} to review`) : ["- none"]),
    "",
    "Most common reasons:",
    ...(r.topReasons.length ? r.topReasons.map((t) => `- ${t.label}: ${t.count}`) : ["- none"]),
    "",
    "Pallets:",
    ...(r.pallets.length ? r.pallets.map((p) => `- ${p.label} (${p.flow === "build" ? "built" : "broken down"}${p.finished ? ", finished" : ""}): ${p.checks} checks, ${p.fail} failed, ${p.review} to review`) : ["- none"]),
    "",
    "Failures:",
    ...(r.problems.length ? r.problems.map((p) => `- ${problemLine(p)}`) : ["- none"]),
    ...(r.moreProblems ? [`- and ${r.moreProblems} more`] : []),
    "",
    `Full report: ${siteUrl}/reports?from=${encodeURIComponent(r.from)}&to=${encodeURIComponent(r.to)}`,
    "Sent by the case check prototype.",
  ].join("\n");

  const rows = (cells: string[][]) => cells.map((c) => `<tr>${c.map((x) => `<td style="padding:4px 8px;border-top:1px solid #ddd">${escapeHtml(x)}</td>`).join("")}</tr>`).join("");
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#111">
<h2 style="margin:0 0 4px">Shift report</h2>
<p style="color:#555;margin:0 0 12px">${escapeHtml(window)}</p>
<p><strong>${r.total}</strong> checks: ${r.pass} passed, ${r.review} to review, <strong>${r.fail} failed</strong> (pass rate ${pct(r.passRate)}).</p>
${r.alerts ? `<p>Alert emails: ${r.alerts.sent} sent, ${r.alerts.grouped} held into a later email, ${r.alerts.failed} not delivered.</p>` : ""}
<h3>By stage</h3><table style="border-collapse:collapse">${rows(r.byStage.map((s) => [s.stage, `${s.checks} checks`, `${s.fail} failed`, `${s.review} to review`])) || "<tr><td>none</td></tr>"}</table>
<h3>Most common reasons</h3><table style="border-collapse:collapse">${rows(r.topReasons.map((t) => [t.label, String(t.count)])) || "<tr><td>none</td></tr>"}</table>
<h3>Pallets</h3><table style="border-collapse:collapse">${rows(r.pallets.map((p) => [p.label, p.flow === "build" ? "built" : "broken down", `${p.checks} checks`, `${p.fail} failed`, `${p.review} to review`])) || "<tr><td>none</td></tr>"}</table>
<h3>Failures</h3><ul>${r.problems.map((p) => `<li><a href="${escapeHtml(`${siteUrl}/checks/${p.id}`)}">${escapeHtml(problemLine(p))}</a></li>`).join("") || "<li>none</li>"}${r.moreProblems ? `<li>and ${r.moreProblems} more</li>` : ""}</ul>
<p style="color:#777;font-size:12px">Sent by the case check prototype.</p>
</body></html>`;
  return { subject, text, html };
}

/** The window ending now (rounded down to the minute) and starting `hours` before. */
export function lastHours(hours: number, now = Date.now()): { from: string; to: string } {
  const to = Math.floor(now / 60_000) * 60_000;
  return { from: new Date(to - hours * 3_600_000).toISOString(), to: new Date(to).toISOString() };
}
