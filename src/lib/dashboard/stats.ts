/**
 * The dashboard's numbers, worked out from saved checks (the `checks` table). Pure functions, so
 * they are tested without a database; the page fetches the rows and hands them in.
 */
import { FINDING_LABELS } from "@/lib/results/judge";
import type { CheckKind, FindingCode, Verdict } from "@/lib/results/types";

/** The columns the dashboard reads from each saved check. */
export const DASHBOARD_COLUMNS =
  "id, captured_at, kind, layer, verdict, summary, cases_found, findings, overlay_key, photo_key, model_ms:details->modelMs, layout:details->layout";

/** Most rows one dashboard view reads. */
export const DASHBOARD_ROW_LIMIT = 2000;

export interface DashboardRow {
  id: string;
  captured_at: string;
  kind: CheckKind;
  layer: number | null;
  verdict: Verdict;
  summary: string;
  cases_found: number;
  findings: { code: FindingCode; verdict: Exclude<Verdict, "pass"> }[] | null;
  overlay_key: string | null;
  photo_key: string | null;
  /** How long the carton model took on the phone, from the saved details; absent on some checks. */
  model_ms: unknown;
  /** Where the cases are in the picture (details.layout), to frame it on them; absent on older checks. */
  layout?: unknown;
}

export const RANGES = {
  "24h": { label: "24 hours", hours: 24, unit: "hour" },
  "7d": { label: "7 days", hours: 24 * 7, unit: "day" },
  "30d": { label: "30 days", hours: 24 * 30, unit: "day" },
  "90d": { label: "90 days", hours: 24 * 90, unit: "day" },
} as const;

export type RangeKey = keyof typeof RANGES;
export const DEFAULT_RANGE: RangeKey = "7d";

export function parseRange(value: unknown): RangeKey {
  return typeof value === "string" && Object.hasOwn(RANGES, value) ? (value as RangeKey) : DEFAULT_RANGE;
}

/** The start of a range ending now, as an ISO time. */
export function rangeStart(range: RangeKey, now: Date): string {
  return new Date(now.getTime() - RANGES[range].hours * 3_600_000).toISOString();
}

export const VERDICTS: readonly Verdict[] = ["pass", "review", "fail"];
export const KINDS: readonly CheckKind[] = ["case", "layer", "pallet"];

export interface DashboardSummary {
  total: number;
  pass: number;
  review: number;
  fail: number;
  /** Share that passed outright, 0..1; null with no checks. */
  passRate: number | null;
  /** Cases the model found, added up over every check. */
  casesInspected: number;
  /** Median time the model took on the phone, in ms; null when no check recorded it. */
  medianModelMs: number | null;
  /** Each problem counted once per check it appears in, most common first. */
  reasons: { code: FindingCode; label: string; count: number }[];
  /** Per check type, only the types that have checks. */
  byKind: { kind: CheckKind; total: number; pass: number; passRate: number }[];
}

export function summarizeChecks(rows: readonly DashboardRow[]): DashboardSummary {
  const counts = { pass: 0, review: 0, fail: 0 };
  const reasons = new Map<FindingCode, number>();
  const kinds = new Map<CheckKind, { total: number; pass: number }>();
  const times: number[] = [];
  let cases = 0;
  for (const r of rows) {
    counts[r.verdict]++;
    cases += r.cases_found;
    const k = kinds.get(r.kind) ?? { total: 0, pass: 0 };
    k.total++;
    if (r.verdict === "pass") k.pass++;
    kinds.set(r.kind, k);
    for (const code of new Set((r.findings ?? []).map((f) => f.code))) {
      if (Object.hasOwn(FINDING_LABELS, code)) reasons.set(code, (reasons.get(code) ?? 0) + 1);
    }
    if (typeof r.model_ms === "number" && Number.isFinite(r.model_ms) && r.model_ms >= 0) times.push(r.model_ms);
  }
  const total = rows.length;
  return {
    total,
    ...counts,
    passRate: total ? counts.pass / total : null,
    casesInspected: cases,
    medianModelMs: median(times),
    reasons: [...reasons]
      .map(([code, count]) => ({ code, label: FINDING_LABELS[code], count }))
      .toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    byKind: KINDS.flatMap((kind) => {
      const k = kinds.get(kind);
      return k ? [{ kind, total: k.total, pass: k.pass, passRate: k.pass / k.total }] : [];
    }),
  };
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = xs.toSorted((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface Bucket {
  /** Start of the bucket, as a wall-clock label key: "2026-12-13" (days) or "2026-12-13T19" (hours). */
  key: string;
  pass: number;
  review: number;
  fail: number;
}

/**
 * Checks per hour or per day across a range, every bucket present (empty ones count zero), oldest
 * first. `offsetMinutes(ms)` gives the viewer's time-zone offset at a moment, as
 * Date#getTimezoneOffset does (minutes behind UTC), so buckets follow the viewer's own days.
 */
export function bucketChecks(
  rows: readonly Pick<DashboardRow, "captured_at" | "verdict">[],
  range: RangeKey,
  now: Date,
  offsetMinutes: (ms: number) => number = () => 0,
): Bucket[] {
  const { hours, unit } = RANGES[range];
  const keyOf = (ms: number) => {
    const wall = new Date(ms - offsetMinutes(ms) * 60_000).toISOString();
    return unit === "hour" ? wall.slice(0, 13) : wall.slice(0, 10);
  };
  const end = now.getTime();
  const start = end - hours * 3_600_000;
  const buckets = new Map<string, Bucket>();
  const step = unit === "hour" ? 3_600_000 : 86_400_000;
  // Walk from the bucket holding the start to the one holding now; a key repeats at most once
  // around a clock change, and the Map keeps one.
  for (let t = start; t < end + step; t += step) {
    const key = keyOf(Math.min(t, end));
    if (!buckets.has(key)) buckets.set(key, { key, pass: 0, review: 0, fail: 0 });
  }
  for (const r of rows) {
    const ms = Date.parse(r.captured_at);
    if (!(ms >= start && ms <= end)) continue;
    const b = buckets.get(keyOf(ms));
    if (b) b[r.verdict]++;
  }
  return [...buckets.values()].toSorted((a, b) => a.key.localeCompare(b.key));
}
