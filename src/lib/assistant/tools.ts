/**
 * Read-only questions an assistant can ask about the saved check results.
 *
 * These are plain functions over the ResultsStore interface, so they work on the sample data today
 * and on the database later without changes. The MCP server (mcp/server.ts) wraps them as tools;
 * an in-app chat could call the same functions. Nothing here can change data: the store has no
 * write methods.
 *
 * All times are ISO 8601 in UTC.
 */
import type { ResultsStore } from "../results/store";
import { summarize } from "../results/summary";
import type { CaseCheck, CheckKind, CheckResult, Finding, FindingCode, LayerCheck, Verdict } from "../results/types";

export const CHECK_KINDS = ["case", "layer", "pallet"] as const satisfies readonly CheckKind[];
export const VERDICTS = ["pass", "fail", "review"] as const satisfies readonly Verdict[];
export const FINDING_CODES = [
  "tape_off_center",
  "tape_crooked",
  "top_bulging",
  "size_mismatch",
  "label_missing",
  "barcode_unreadable",
  "label_wrong_side",
  "damage",
  "case_missing",
  "case_shifted",
  "case_rotated",
  "overhang",
  "label_not_facing_out",
  "pallet_lean",
] as const satisfies readonly FindingCode[];

export const MAX_LIST = 100;

export interface TimeRange {
  /** Inclusive start, ISO 8601. */
  from?: string;
  /** Exclusive end, ISO 8601. */
  to?: string;
}

function parseTime(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Error(`"${name}" is not a valid ISO 8601 date/time: ${value}`);
  return t;
}

function timeFilter(range: TimeRange): (r: CheckResult) => boolean {
  const from = parseTime(range.from, "from");
  const to = parseTime(range.to, "to");
  if (from !== undefined && to !== undefined && from >= to) {
    throw new Error(`"from" (${range.from}) must be before "to" (${range.to})`);
  }
  return (r) => {
    const t = Date.parse(r.capturedAt);
    return (from === undefined || t >= from) && (to === undefined || t < to);
  };
}

function span(results: readonly CheckResult[]): { first: string; last: string } | null {
  if (!results.length) return null;
  const times = results.map((r) => r.capturedAt).toSorted();
  return { first: times[0], last: times[times.length - 1] };
}

const findingRow = (f: Finding) => ({ code: f.code, verdict: f.verdict, detail: f.detail, ...(f.slot ? { slot: f.slot } : {}) });

/** A compact, one-line-per-check view, for lists. */
function compact(r: CheckResult) {
  return {
    id: r.id,
    kind: r.kind,
    verdict: r.verdict,
    capturedAt: r.capturedAt,
    palletId: r.palletId,
    ...(r.kind === "case" ? { placedAt: r.placedAt } : {}),
    ...(r.kind === "layer" ? { layer: r.layer } : {}),
    hasPhoto: r.photo !== null,
    findings: r.findings.map(findingRow),
  };
}

/** Pass rate and the most common failure reasons for a time range (default: all data). */
export async function lineSummary(store: ResultsStore, args: TimeRange & { kind?: CheckKind } = {}) {
  const all = await store.listResults();
  const inRange = timeFilter(args);
  const rows = all.filter((r) => inRange(r) && (!args.kind || r.kind === args.kind));
  const s = summarize(rows);
  return {
    sample: store.isSample,
    timesAreUtc: true,
    dataAvailable: span(all),
    matched: span(rows),
    total: s.total,
    pass: s.pass,
    fail: s.fail,
    review: s.review,
    passRate: s.passRate === null ? null : Math.round(s.passRate * 1000) / 1000,
    byKind: s.byKind,
    byReason: s.byReason,
  };
}

export interface ListChecksArgs extends TimeRange {
  kind?: CheckKind;
  verdict?: Verdict;
  palletId?: string;
  finding?: FindingCode;
  limit?: number;
}

/** Checks matching the filters, newest first. */
export async function listChecks(store: ResultsStore, args: ListChecksArgs = {}) {
  const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 20)), MAX_LIST);
  const inRange = timeFilter(args);
  const rows = (await store.listResults({ kind: args.kind, verdict: args.verdict, palletId: args.palletId })).filter(
    (r) => inRange(r) && (!args.finding || r.findings.some((f) => f.code === args.finding)),
  );
  return {
    sample: store.isSample,
    timesAreUtc: true,
    matched: rows.length,
    returned: Math.min(rows.length, limit),
    checks: rows.slice(0, limit).map(compact),
  };
}

/** Everything saved for one check, including its measurements. Null if there is no such check. */
export async function getCheck(store: ResultsStore, id: string) {
  const r = await store.getResult(id);
  return r ? { sample: store.isSample, timesAreUtc: true, check: r } : null;
}

/** All pallets, newest first, with how many checks passed, failed or need review on each. */
export async function listPallets(store: ResultsStore) {
  const [pallets, results] = await Promise.all([store.listPallets(), store.listResults()]);
  return {
    sample: store.isSample,
    timesAreUtc: true,
    pallets: pallets.map((p) => {
      const s = summarize(results.filter((r) => r.palletId === p.id));
      return { ...p, status: p.finishedAt ? "finished" : "in progress", checks: s.total, pass: s.pass, fail: s.fail, review: s.review };
    }),
  };
}

/**
 * The per-pallet map: for each layer, which case went in which slot and how its checks went,
 * plus the cases rejected before stacking. Null if there is no such pallet.
 */
export async function palletReport(store: ResultsStore, palletId: string) {
  const pallet = await store.getPallet(palletId);
  if (!pallet) return null;
  const results = await store.listResults({ palletId });
  const sku = await store.getSku(pallet.skuId);
  const cases = results.filter((r): r is CaseCheck => r.kind === "case");
  const layerChecks = results.filter((r): r is LayerCheck => r.kind === "layer");
  const caseById = new Map(cases.map((c) => [c.id, c]));
  const layers = [...new Set(cases.filter((c) => c.placedAt).map((c) => c.placedAt!.layer))].toSorted((a, b) => a - b);
  const palletCheck = results.find((r) => r.kind === "pallet") ?? null;

  return {
    sample: store.isSample,
    timesAreUtc: true,
    pallet: { ...pallet, status: pallet.finishedAt ? "finished" : "in progress" },
    sku,
    summary: (({ total, pass, fail, review }) => ({ total, pass, fail, review }))(summarize(results)),
    layers: layers.map((layer) => {
      const lc = layerChecks.find((l) => l.layer === layer) ?? null;
      const placed = cases.filter((c) => c.placedAt?.layer === layer).toSorted((a, b) => a.placedAt!.slot - b.placedAt!.slot);
      return {
        layer,
        layerCheck: lc ? { id: lc.id, verdict: lc.verdict, findings: lc.findings.map(findingRow) } : null,
        slots: placed.map((c) => ({
          slot: c.placedAt!.slot,
          caseId: c.id,
          caseVerdict: c.verdict,
          caseFindings: c.findings.map((f) => f.code),
          ...(lc ? (({ dxMm, dyMm, rotationDeg }) => ({ dxMm: Math.round(dxMm), dyMm: Math.round(dyMm), rotationDeg: Math.round(rotationDeg * 10) / 10 }))(
            lc.slots.find((s) => s.caseId === c.id) ?? { dxMm: 0, dyMm: 0, rotationDeg: 0 },
          ) : {}),
        })),
      };
    }),
    rejectedBeforeStacking: cases
      .filter((c) => !c.placedAt)
      .map((c) => ({ caseId: c.id, capturedAt: c.capturedAt, findings: c.findings.map(findingRow) })),
    palletCheck: palletCheck ? { id: palletCheck.id, verdict: palletCheck.verdict, findings: palletCheck.findings.map(findingRow) } : null,
    unknownCaseIds: layerChecks.flatMap((l) => l.slots.map((s) => s.caseId)).filter((id): id is string => !!id && !caseById.has(id)),
  };
}

/** Checks, failures and reviews per hour (UTC), to spot when problems cluster. */
export async function problemsByHour(store: ResultsStore, args: TimeRange & { kind?: CheckKind } = {}) {
  const inRange = timeFilter(args);
  const rows = (await store.listResults({ kind: args.kind })).filter(inRange);
  const buckets = new Map<string, CheckResult[]>();
  for (const r of rows) {
    const hour = `${r.capturedAt.slice(0, 13)}:00:00Z`;
    buckets.set(hour, [...(buckets.get(hour) ?? []), r]);
  }
  return {
    sample: store.isSample,
    timesAreUtc: true,
    hours: [...buckets]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([hourStart, rs]) => {
        const s = summarize(rs);
        return { hourStart, checks: s.total, fail: s.fail, review: s.review, topReasons: s.byReason.slice(0, 3) };
      }),
  };
}
