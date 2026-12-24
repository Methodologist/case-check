/**
 * Read-only questions an assistant can ask about the saved checks.
 *
 * Plain functions over a LineSource, so they answer from the real saved checks (db-source.ts) or
 * from the generated sample shift (sample-source.ts) alike. The MCP server (mcp.ts) wraps them as
 * tools, and the read API serves some of the same answers. Nothing here can change data: a
 * LineSource has no write methods.
 *
 * All times are ISO 8601 in UTC.
 */
import type { CheckFilter, LineCheck, LinePallet, LineSource } from "../records/types";
import { FACES, faceOf, verification, type Verification } from "../records/verification";
import { stageOf, stageOrder } from "../records/types";
import { summarize } from "../results/summary";
import type { CheckKind, Finding, FindingCode, Verdict } from "../results/types";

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

function parseTime(value: string | undefined, name: string): string | undefined {
  if (value === undefined) return undefined;
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Error(`"${name}" is not a valid ISO 8601 date/time: ${value}`);
  return new Date(t).toISOString();
}

/** The range checked and normalised to ISO 8601 UTC. */
function checkedRange(range: TimeRange): TimeRange {
  const from = parseTime(range.from, "from");
  const to = parseTime(range.to, "to");
  if (from !== undefined && to !== undefined && from >= to) {
    throw new Error(`"from" (${range.from}) must be before "to" (${range.to})`);
  }
  return { from, to };
}

function span(checks: readonly LineCheck[]): { first: string; last: string } | null {
  if (!checks.length) return null;
  const times = checks.map((c) => c.capturedAt).toSorted();
  return { first: times[0], last: times[times.length - 1] };
}

const findingRow = (f: Finding) => ({ code: f.code, verdict: f.verdict, detail: f.detail, ...(f.slot ? { slot: f.slot } : {}) });

/** A pallet found by its id or its label ("P-1003"), so people can use the name they know. */
export async function findPallet(source: LineSource, ref: string): Promise<LinePallet | null> {
  const byId = await source.getPallet(ref);
  if (byId) return byId;
  const wanted = ref.trim().toLowerCase();
  return (await source.listPallets()).find((p) => p.label.toLowerCase() === wanted) ?? null;
}

/** A compact, one-line-per-check view, for lists. */
function compact(c: LineCheck, pallets: ReadonlyMap<string, LinePallet>) {
  const pallet = c.palletId ? pallets.get(c.palletId) : undefined;
  return {
    id: c.id,
    kind: c.kind,
    stage: stageOf(c.kind, pallet?.flow ?? null),
    verdict: c.verdict,
    capturedAt: c.capturedAt,
    pallet: pallet ? pallet.label : null,
    ...(c.layer !== null ? { layer: c.layer } : {}),
    hasPhoto: c.hasPhoto,
    findings: c.findings.map(findingRow),
  };
}

const palletMap = async (source: LineSource) => new Map((await source.listPallets()).map((p) => [p.id, p]));

/** Pass rate and the most common failure reasons for a time range (default: all data). */
export async function lineSummary(source: LineSource, args: TimeRange & { kind?: CheckKind } = {}) {
  const range = checkedRange(args);
  const [all, pallets] = await Promise.all([source.listChecks(), palletMap(source)]);
  const from = range.from ? Date.parse(range.from) : -Infinity;
  const to = range.to ? Date.parse(range.to) : Infinity;
  const rows = all.filter((c) => {
    const t = Date.parse(c.capturedAt);
    return t >= from && t < to && (!args.kind || c.kind === args.kind);
  });
  const s = summarize(rows);
  const byStage = new Map<string, { checks: number; fail: number; review: number }>();
  for (const c of rows) {
    const stage = stageOf(c.kind, (c.palletId && pallets.get(c.palletId)?.flow) || null);
    const b = byStage.get(stage) ?? { checks: 0, fail: 0, review: 0 };
    b.checks++;
    if (c.verdict !== "pass") b[c.verdict]++;
    byStage.set(stage, b);
  }
  return {
    sample: source.isSample,
    timesAreUtc: true,
    dataAvailable: span(all),
    matched: span(rows),
    total: s.total,
    pass: s.pass,
    fail: s.fail,
    review: s.review,
    passRate: s.passRate === null ? null : Math.round(s.passRate * 1000) / 1000,
    byKind: s.byKind,
    byStage: Object.fromEntries(byStage),
    byReason: s.byReason,
    palletsTouched: new Set(rows.map((c) => c.palletId).filter(Boolean)).size,
  };
}

export interface ListChecksArgs extends TimeRange {
  kind?: CheckKind;
  verdict?: Verdict;
  /** A pallet's id or label. */
  pallet?: string;
  finding?: FindingCode;
  limit?: number;
}

/** Checks matching the filters, newest first. */
export async function listChecks(source: LineSource, args: ListChecksArgs = {}) {
  const limit = Math.min(Math.max(1, Math.floor(args.limit ?? 20)), MAX_LIST);
  const range = checkedRange(args);
  const filter: CheckFilter = { kind: args.kind, verdict: args.verdict, ...range };
  if (args.pallet) {
    const p = await findPallet(source, args.pallet);
    if (!p) throw new Error(`No pallet "${args.pallet}". Use list_pallets to see them.`);
    filter.palletId = p.id;
  }
  const [rows, pallets] = await Promise.all([source.listChecks(filter), palletMap(source)]);
  const matched = args.finding ? rows.filter((c) => c.findings.some((f) => f.code === args.finding)) : rows;
  return {
    sample: source.isSample,
    timesAreUtc: true,
    matched: matched.length,
    returned: Math.min(matched.length, limit),
    checks: matched.slice(0, limit).map((c) => compact(c, pallets)),
  };
}

/** Everything saved for one check. Null if there is no such check. */
export async function getCheck(source: LineSource, id: string) {
  const c = await source.getCheck(id);
  if (!c) return null;
  const pallet = c.palletId ? await source.getPallet(c.palletId) : null;
  return {
    sample: source.isSample,
    timesAreUtc: true,
    check: { ...c, stage: stageOf(c.kind, pallet?.flow ?? null), pallet: pallet ? { id: pallet.id, label: pallet.label, flow: pallet.flow } : null },
  };
}

/** All pallets, newest first, with how many of their checks passed, failed or need review. */
export async function listPallets(source: LineSource) {
  const [pallets, checks] = await Promise.all([source.listPallets(), source.listChecks()]);
  return {
    sample: source.isSample,
    timesAreUtc: true,
    pallets: pallets.map((p) => {
      const s = summarize(checks.filter((c) => c.palletId === p.id));
      return {
        ...p,
        status: p.archivedAt ? "archived" : p.finishedAt ? "finished" : "in progress",
        checks: s.total,
        pass: s.pass,
        fail: s.fail,
        review: s.review,
      };
    }),
  };
}

/**
 * The per-pallet map: the pallet's checks in the order they happen (building: cases, layers, the
 * finished pallet; breaking down: the incoming pallet, layers, cases), each layer with its checks
 * and the problems found in its slots. Null if there is no such pallet.
 */
export async function palletReport(source: LineSource, ref: string) {
  const pallet = await findPallet(source, ref);
  if (!pallet) return null;
  // In the order the photos are taken: by stage, the sides front, right, back, left, then by time.
  const faceRank = (c: LineCheck) => {
    const f = faceOf(c);
    return f === null ? FACES.length : FACES.indexOf(f);
  };
  const checks = (await source.listChecks({ palletId: pallet.id })).toSorted(
    (a, b) => stageOrder(a.kind, pallet.flow) - stageOrder(b.kind, pallet.flow) || faceRank(a) - faceRank(b) || a.capturedAt.localeCompare(b.capturedAt),
  );
  const row = (c: LineCheck) => ({
    id: c.id,
    kind: c.kind,
    stage: stageOf(c.kind, pallet.flow),
    /** Which side of the pallet, for a side photo taken as a step of the guided sequence. */
    face: faceOf(c),
    verdict: c.verdict,
    capturedAt: c.capturedAt,
    summary: c.summary,
    /** Which saved picture to show: the photo with what was found drawn on it, the photo, or none. */
    picture: c.hasOverlay ? ("found" as const) : c.hasPhoto ? ("photo" as const) : null,
    /** The drawn picture's version, for links that must never show an older one from a cache. */
    pictureVersion: c.hasOverlay ? (c.overlayVersion ?? null) : null,
    findings: c.findings.map(findingRow),
  });
  const layers = [...new Set(checks.map((c) => c.layer).filter((l): l is number => l !== null))].toSorted((a, b) => a - b);
  const s = summarize(checks);
  return {
    sample: source.isSample,
    timesAreUtc: true,
    pallet: { ...pallet, status: pallet.finishedAt ? "finished" : "in progress" },
    summary: { total: s.total, pass: s.pass, fail: s.fail, review: s.review, byReason: s.byReason },
    verification: verificationRow(verification(pallet, checks)),
    layers: layers.map((layer) => {
      const here = checks.filter((c) => c.layer === layer);
      const slotProblems = here
        .filter((c) => c.kind === "layer")
        .flatMap((c) => c.findings.filter((f) => f.slot !== undefined).map((f) => ({ slot: f.slot!, ...findingRow(f) })))
        .toSorted((a, b) => a.slot - b.slot);
      return { layer, checks: here.map(row), slotProblems };
    }),
    /** Checks with no layer: cases checked on their own, and pallet-side photos. */
    otherChecks: checks.filter((c) => c.layer === null).map(row),
  };
}

/** The guided sequence (Pallet Build Verification or Inbound Pallet Audit) in a compact form. */
function verificationRow(v: Verification) {
  return {
    name: v.name,
    stepsDone: v.done,
    stepsTotal: v.total,
    /** verified, review or rejected once every step is photographed; null before that. */
    result: v.result,
    missing: v.steps.filter((s) => !s.checkId).map((s) => s.label),
    steps: v.steps.map((s) => ({ step: s.label, verdict: s.verdict, checkId: s.checkId })),
  };
}

/** Checks, failures and reviews per hour (UTC), to spot when problems cluster. */
export async function problemsByHour(source: LineSource, args: TimeRange & { kind?: CheckKind } = {}) {
  const range = checkedRange(args);
  const rows = await source.listChecks({ kind: args.kind, ...range });
  const buckets = new Map<string, LineCheck[]>();
  for (const c of rows) {
    const hour = `${c.capturedAt.slice(0, 13)}:00:00Z`;
    buckets.set(hour, [...(buckets.get(hour) ?? []), c]);
  }
  return {
    sample: source.isSample,
    timesAreUtc: true,
    hours: [...buckets]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([hourStart, cs]) => {
        const s = summarize(cs);
        return { hourStart, checks: s.total, fail: s.fail, review: s.review, topReasons: s.byReason.slice(0, 3) };
      }),
  };
}
