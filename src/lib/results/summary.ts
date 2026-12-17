/** Numbers for the dashboard, worked out from a list of results. */
import type { CheckKind, FindingCode, Verdict } from "./types";

/** What a summary needs from a check: both saved checks and sample results have it. */
export interface Summarizable {
  kind: CheckKind;
  verdict: Verdict;
  findings: readonly { code: FindingCode }[];
}

export interface Summary {
  total: number;
  pass: number;
  fail: number;
  review: number;
  /** Share of checks that passed outright, 0..1; null when there are no checks. */
  passRate: number | null;
  byKind: Record<CheckKind, number>;
  /** Each finding counted once per check it appears in, most common first. */
  byReason: { code: FindingCode; count: number }[];
}

export function summarize(results: readonly Summarizable[]): Summary {
  const s: Summary = {
    total: results.length,
    pass: 0,
    fail: 0,
    review: 0,
    passRate: null,
    byKind: { case: 0, layer: 0, pallet: 0 },
    byReason: [],
  };
  const reasons = new Map<FindingCode, number>();
  for (const r of results) {
    s[r.verdict]++;
    s.byKind[r.kind]++;
    for (const code of new Set(r.findings.map((f) => f.code))) {
      reasons.set(code, (reasons.get(code) ?? 0) + 1);
    }
  }
  s.passRate = s.total ? s.pass / s.total : null;
  s.byReason = [...reasons]
    .map(([code, count]) => ({ code, count }))
    .toSorted((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return s;
}
