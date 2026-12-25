/**
 * Checking a saved photo again: what the browser sends, and how it goes into the saved check. Both checks
 * run again, with the current models and rules, and both results are replaced; the result before is kept
 * in details.rechecks. (A browser still sending the older damage-only form changes only the damage result.)
 */
import { z } from "zod";
import { casesNamed, findingCases, readLayout, worse, type SavedLayout } from "@/lib/records/stack";
import type { LineCheck } from "@/lib/records/types";
import type { Area, CheckKind, Finding, Verdict } from "@/lib/results/types";
import { MAX_CODES, seenCode, unreadCode } from "./codes";
import { finding, type CheckRow } from "./saved";

const verdict = z.enum(["pass", "review", "fail"]);

/** The alignment check run again: as the camera page would save it, in the saved check's case order. */
const alignmentInput = z.object({
  verdict: verdict.nullable(),
  summary: z.string().max(1500),
  findings: z.array(finding.refine((f) => f.code !== "damage", "no damage")).max(200),
  /** Per case, in the order of the check's saved layout: what alignment alone said; empty when it has none. */
  cases: z.array(verdict.nullable()).max(500),
  /** Per case, the planned slot it was matched to (layer photos); empty when there is no layout. */
  slots: z.array(z.number().int().min(1).max(999).nullable()).max(500),
  details: z.object({
    basis: z.enum(["layer", "relative"]).nullable(),
    markers: z.array(z.number().int()).max(50),
    sharpness: z.number().nullable(),
    measurement: z.record(z.string(), z.unknown()).nullable(),
    note: z.string().max(1000).nullable(),
    orientationNote: z.string().max(1000).nullable(),
  }),
});

export const recheckInput = z.object({
  verdict: verdict.nullable(),
  summary: z.string().min(1).max(1500),
  findings: z.array(finding.refine((f) => f.code === "damage", "only damage")).max(200),
  /** Per case, in the order of the check's saved layout; empty when it has none. */
  cases: z.array(verdict.nullable()).max(500),
  scores: z.array(z.number().min(0).max(1).nullable()).max(500),
  model: z.string().min(1).max(80),
  /** The alignment result found now; without it the saved one stays. */
  alignment: alignmentInput.optional(),
  /** Barcodes and QR codes read now (null: the reader failed); without them the saved list stays. */
  codes: z.array(seenCode).max(MAX_CODES).nullable().optional(),
  codesNote: z.string().max(300).nullable().optional(),
  codesUnread: z.array(unreadCode).max(MAX_CODES).optional(),
});
export type RecheckInput = z.infer<typeof recheckInput>;

type Saved = Pick<CheckRow, "verdict" | "summary" | "findings" | "details">;

/** How many earlier results a check keeps. */
const KEPT = 5;

const worstOf = (vs: readonly (Verdict | null)[]) => vs.reduce(worse, null);

/** The check's own alignment result: as saved with it, else what is left once its damage findings are taken out. */
function alignmentOf(c: Saved, others: Finding[]): Verdict | null {
  const checks = c.details.checks as { alignment?: Verdict | null } | null | undefined;
  if (checks && "alignment" in checks) return checks.alignment ?? null;
  return others.length === c.findings.length ? c.verdict : (worstOf(others.map((f) => f.verdict)) ?? "pass");
}

/**
 * The saved check with its results replaced (both, or damage only when `input.alignment` is missing), or
 * null if the cases don't match the saved ones. `drawn`: whether the picture of what was found was drawn
 * again too; `alignmentDrawn`: whether that picture shows the alignment as well, or only the cases and the
 * new damage result.
 */
export function applyRecheck(c: Saved, input: RecheckInput, at: string, drawn = true, alignmentDrawn = true): Saved | null {
  const next = applyResults(c, input, at, drawn, alignmentDrawn);
  if (!next || input.codes === undefined) return next;
  return { ...next, details: { ...next.details, codes: input.codes, codesNote: input.codesNote ?? null, codesUnread: input.codesUnread ?? [] } };
}

function applyResults(c: Saved, input: RecheckInput, at: string, drawn: boolean, alignmentDrawn: boolean): Saved | null {
  const layout = readLayout(c.details);
  if (layout && layout.cases.length !== input.cases.length) return null;
  const fresh = input.alignment;
  if (fresh && layout && (fresh.cases.length !== layout.cases.length || fresh.slots.length !== layout.cases.length)) return null;
  if (fresh) return applyBoth(c, input, fresh, layout, at, drawn);
  const before = c.findings.filter((f) => f.code === "damage");
  const others = c.findings.filter((f) => f.code !== "damage");
  const alignment = alignmentOf(c, others);
  const hits = (fs: Finding[], i: number) => fs.filter((f) => layout && findingCases(f, layout).includes(i)).map((f) => f.verdict);
  const cases = layout?.cases.map((k, i) => {
    // What alignment alone said of the case: its findings, else the saved verdict unless damage made it so.
    const aligned = worstOf(hits(others, i)) ?? (hits(before, i).length ? (alignment ? "pass" : null) : k.v);
    return { ...k, v: worse(aligned, input.cases[i]) };
  });
  const cut = c.summary.search(/(?:^|\. )Damage: /);
  const kept = (cut < 0 ? c.summary : c.summary.slice(0, cut)).replace(/\.$/, "");
  const earlier = Array.isArray(c.details.rechecks) ? c.details.rechecks : [];
  return {
    verdict: worse(alignment, input.verdict) ?? "review",
    summary: [kept, input.summary].filter(Boolean).join(". ").slice(0, 2000),
    findings: [...others, ...(input.findings as Finding[])],
    details: {
      ...c.details,
      checks: { alignment, damage: input.verdict },
      damageModel: input.model,
      damageScores: input.scores,
      damageNote: null,
      ...(layout ? { layout: { ...layout, cases } } : {}),
      rechecks: [...earlier, { at, drawn, ...(drawn && !alignmentDrawn ? { alignment: false } : {}), was: { verdict: c.verdict, findings: before, scores: c.details.damageScores ?? null } }].slice(-KEPT),
    },
  };
}

/** Both results replaced: the alignment and the damage found now, the saved ones kept in details.rechecks. */
function applyBoth(c: Saved, input: RecheckInput, fresh: NonNullable<RecheckInput["alignment"]>, layout: SavedLayout | null, at: string, drawn: boolean): Saved {
  const cases = layout?.cases.map((k, i) => {
    // The slot found now, or none: a case no longer matched to a slot mustn't keep the old one.
    const { slot: _was, ...rest } = k; // eslint-disable-line @typescript-eslint/no-unused-vars
    const slot = fresh.slots[i];
    return { ...rest, v: worse(fresh.cases[i], input.cases[i]), ...(slot !== null ? { slot } : {}) };
  });
  const earlier = Array.isArray(c.details.rechecks) ? c.details.rechecks : [];
  const checks = c.details.checks as { alignment?: Verdict | null } | null | undefined;
  return {
    verdict: worse(fresh.verdict, input.verdict) ?? "review",
    summary: [fresh.summary, input.summary].filter(Boolean).join(". ").slice(0, 2000),
    findings: [...(fresh.findings as Finding[]), ...(input.findings as Finding[])],
    details: {
      ...c.details,
      ...fresh.details,
      checks: { alignment: fresh.verdict, damage: input.verdict },
      damageModel: input.model,
      damageScores: input.scores,
      damageNote: null,
      ...(layout ? { layout: { ...layout, cases } } : {}),
      rechecks: [
        ...earlier,
        { at, drawn, both: true, was: { verdict: c.verdict, alignment: checks?.alignment ?? null, findings: c.findings, scores: c.details.damageScores ?? null } },
      ].slice(-KEPT),
    },
  };
}

const overlap = (a: Area, b: Area) => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / (a.w * a.h + b.w * b.h - w * h);
};

/**
 * For each case found now, which saved case it is; null unless every case pairs up one to one, since a
 * result put on the wrong case is worse than the old one.
 */
export function matchCases(layout: SavedLayout, found: readonly Area[]): number[] | null {
  if (found.length !== layout.cases.length) return null;
  const out = found.map((f) => layout.cases.findIndex((c) => overlap(c, f) >= 0.5));
  return out.includes(-1) || new Set(out).size !== out.length ? null : out;
}

/** What the browser needs to check one saved photo again. */
export interface RecheckPhoto {
  id: string;
  kind: CheckKind;
  layer: number | null;
  markerMm: number | null;
  layout: SavedLayout | null;
  /** Its findings other than damage. */
  alignment: Finding[];
}

/**
 * The photos to check again, in the order they are taken: those in `steps` (a pallet's verification steps, by check
 * id) in that order first, then the rest oldest first.
 */
export const photosToRecheck = (checks: readonly LineCheck[], steps: readonly (string | null)[] = []): RecheckPhoto[] =>
  checks
    .filter((c) => c.hasPhoto)
    .toSorted((a, b) => {
      const [i, j] = [steps.indexOf(a.id), steps.indexOf(b.id)].map((k) => (k < 0 ? Infinity : k));
      return i - j || a.capturedAt.localeCompare(b.capturedAt);
    })
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      layer: c.layer,
      markerMm: typeof c.details.markerMm === "number" ? c.details.markerMm : null,
      layout: readLayout(c.details),
      alignment: c.findings.filter((f) => f.code !== "damage"),
    }));

/** Whether two sets of findings say the same of the same cases, whatever the exact measurements. */
export function sameFindings(a: readonly Finding[], b: readonly Finding[]): boolean {
  const key = (fs: readonly Finding[]) => fs.map((f) => [f.code, f.verdict, f.slot ?? "", ...casesNamed(f.detail)].join()).sort().join("|");
  return key(a) === key(b);
}
