/**
 * What the read API hands to other systems: checks as CSV rows, and the line signal a PLC, stack
 * light or reject gate can poll. Pure, so the rules are tested without a server.
 */
import type { CheckKind, Verdict } from "../results/types";
import { stageOf, type LineCheck, type LinePallet } from "./types";

export const CSV_COLUMNS = ["id", "captured_at", "kind", "stage", "verdict", "pallet", "layer", "cases_found", "reasons", "summary"] as const;

/**
 * One CSV cell. Quoted when it holds a comma, quote or line break. A cell a spreadsheet would read
 * as a formula (starting =, +, -, @, tab or carriage return) gets a leading apostrophe, so a label
 * typed on the line can't run as a formula on whoever opens the export.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Checks as CSV, a header row first. Line ends are CRLF, as RFC 4180 and Excel expect. */
export function checksCsv(checks: LineCheck[], pallets: Map<string, LinePallet>): string {
  const rows = checks.map((c) => {
    const pallet = c.palletId ? pallets.get(c.palletId) : undefined;
    return [
      c.id,
      c.capturedAt,
      c.kind,
      stageOf(c.kind, pallet?.flow ?? null),
      c.verdict,
      pallet?.label ?? "",
      c.layer,
      c.casesFound,
      c.findings.map((f) => f.detail).join("; "),
      c.summary,
    ]
      .map(csvCell)
      .join(",");
  });
  return [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}

/** PASS: carry on. HOLD: a person should look before it moves on. REJECT: divert it. IDLE: nothing recent. */
export type Signal = "PASS" | "HOLD" | "REJECT" | "IDLE";

const FROM_VERDICT: Record<Verdict, Exclude<Signal, "IDLE">> = { pass: "PASS", review: "HOLD", fail: "REJECT" };

/** The signal for one verdict. */
export const signalOf = (v: Verdict): Exclude<Signal, "IDLE"> => FROM_VERDICT[v];

/** Default for how old the newest check may be before the line reads IDLE: long enough for one case to pass the camera. */
export const DEFAULT_MAX_AGE_S = 120;

export interface LineSignal {
  signal: Signal;
  /** The check the signal comes from, or null when there is none. */
  check: { id: string; kind: CheckKind; verdict: Verdict; capturedAt: string; layer: number | null; reasons: string[] } | null;
  ageSeconds: number | null;
  maxAgeSeconds: number;
}

/** The signal for the newest check: its verdict, or IDLE when there is none newer than maxAge. */
export function lineSignal(newest: LineCheck | null, now: number, maxAgeSeconds = DEFAULT_MAX_AGE_S): LineSignal {
  if (!newest) return { signal: "IDLE", check: null, ageSeconds: null, maxAgeSeconds };
  const ageSeconds = Math.max(0, Math.round((now - Date.parse(newest.capturedAt)) / 1000));
  return {
    signal: ageSeconds > maxAgeSeconds ? "IDLE" : FROM_VERDICT[newest.verdict],
    check: {
      id: newest.id,
      kind: newest.kind,
      verdict: newest.verdict,
      capturedAt: newest.capturedAt,
      layer: newest.layer,
      reasons: newest.findings.map((f) => f.detail),
    },
    ageSeconds,
    maxAgeSeconds,
  };
}
