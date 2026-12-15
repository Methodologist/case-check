/**
 * Pass/fail rules. The camera code measures; these functions decide. Keeping the rules here, as
 * plain functions with named limits, means they are tested once and give the same answer for a
 * real photo, the sample data and any replayed result.
 *
 * Most limits have two levels: past the `review` level a person should look, past `fail` the case
 * or layer is rejected.
 */
import type {
  CaseMeasurements,
  Finding,
  FindingCode,
  SlotMeasurement,
  Sku,
  Verdict,
} from "./types";
import { type LayerPattern, type PalletSize, overhangMm, placedBounds } from "./patterns";

export const LIMITS = {
  tapeOffsetMm: { review: 4, fail: 6 },
  tapeAngleDeg: { review: 2, fail: 4 },
  bulgeMm: { review: 4, fail: 8 },
  sizeMm: { review: 8, fail: 15 },
  // Fail at 0.7, not 0.6: on our own photos intact cases in shadow scored up to about 0.66, and on the
  // test set moving the line from 0.6 to 0.7 marked no more damaged cases as only "review".
  damageScore: { review: 0.35, fail: 0.7 },
  slotShiftMm: { review: 15, fail: 30 },
  slotRotationDeg: { review: 4, fail: 8 },
  // The case block leaves ~10 mm spare on a 48 x 40 pallet; up to about an inch of overhang is
  // commonly tolerated, so a little is flagged for a look and only past 25 mm is it rejected.
  overhangMm: { review: 10, fail: 25 },
  leanDeg: { review: 1, fail: 2 },
} as const;

type Limit = { review: number; fail: number };

function level(value: number, limit: Limit): Verdict {
  if (value > limit.fail) return "fail";
  if (value > limit.review) return "review";
  return "pass";
}

function round(n: number, digits = 0): string {
  return n.toFixed(digits);
}

/**
 * A value that crossed `limit`, shown so it visibly exceeds it: 4.3 mm against a 4 mm limit reads
 * "4.3", not "4", which would look as if it were within the limit.
 */
export function overLimit(value: number, limit: number, digits = 0): string {
  let d = digits;
  while (d < 3 && Number(value.toFixed(d)) <= limit) d++;
  return value.toFixed(d);
}

/** The overall verdict: any fail fails, otherwise any review needs review. */
export function combine(findings: readonly Finding[]): Verdict {
  if (findings.some((f) => f.verdict === "fail")) return "fail";
  if (findings.some((f) => f.verdict === "review")) return "review";
  return "pass";
}

function check(
  out: Finding[],
  code: FindingCode,
  value: number,
  limit: Limit,
  describe: (limitValue: number) => string,
  slot?: number,
) {
  const v = level(value, limit);
  if (v === "pass") return;
  const limitValue = v === "fail" ? limit.fail : limit.review;
  out.push({ code, verdict: v, detail: describe(limitValue), ...(slot ? { slot } : {}) });
}

/**
 * The damage check on one case: pass, a look, or rejected, from the damage model's 0-1 score.
 * `lowest` is its lowest score with the case framed a little tighter or looser: a reject has to
 * hold up every way. On the test photos that turned 2 of 3 false rejects of intact cases into
 * reviews, and 3 of 48 rejects of damaged ones; none of either dropped to a pass.
 */
export function judgeDamage(score: number, lowest = score): Verdict {
  const v = level(score, LIMITS.damageScore);
  return v === "fail" && lowest <= LIMITS.damageScore.fail ? "review" : v;
}

/** The damage finding for one case, or null if it passed. `who` names the case, e.g. "Case 3". */
export function damageFinding(score: number, who?: string, lowest = score): Finding | null {
  const v = judgeDamage(score, lowest);
  if (v === "pass") return null;
  const L = LIMITS.damageScore;
  const unsteady = score > L.fail && v === "review";
  const shown = overLimit(score, v === "fail" ? L.fail : L.review, 2);
  const text = unsteady
    ? `amage model score ${shown}, but ${lowest.toFixed(2)} with the case framed a little differently, so not rejected (review above ${L.review}, reject above ${L.fail} every way)`
    : `amage model score ${shown} (review above ${L.review}, reject above ${L.fail})`;
  return { code: "damage", verdict: v, detail: who ? `${who}: d${text}` : `D${text}` };
}

export function judgeCase(m: CaseMeasurements, sku: Sku): Finding[] {
  const out: Finding[] = [];
  const L = LIMITS;

  check(out, "tape_off_center", Math.abs(m.tapeOffsetMm), L.tapeOffsetMm, (lim) =>
    `Tape ${overLimit(Math.abs(m.tapeOffsetMm), lim)} mm off the seam (limit ${lim} mm)`);
  check(out, "tape_crooked", Math.abs(m.tapeAngleDeg), L.tapeAngleDeg, (lim) =>
    `Tape ${overLimit(Math.abs(m.tapeAngleDeg), lim, 1)}° from the seam (limit ${lim}°)`);
  check(out, "top_bulging", m.bulgeMm, L.bulgeMm, (lim) =>
    `Top bulges ${overLimit(m.bulgeMm, lim)} mm (limit ${lim} mm)`);

  const sizeError = Math.max(Math.abs(m.lengthMm - sku.lengthMm), Math.abs(m.widthMm - sku.widthMm));
  check(out, "size_mismatch", sizeError, L.sizeMm, (lim) =>
    `Measured ${round(m.lengthMm)} × ${round(m.widthMm)} mm, expected ${sku.lengthMm} × ${sku.widthMm} (${overLimit(sizeError, lim)} mm off, limit ±${lim} mm)`);

  const damage = damageFinding(m.damageScore);
  if (damage) out.push(damage);

  if (m.labelSide === null) {
    out.push({ code: "label_missing", verdict: "fail", detail: "No label found" });
  } else {
    if (m.labelSide !== sku.labelSide) {
      out.push({
        code: "label_wrong_side",
        verdict: "fail",
        detail: `Label on the ${m.labelSide}, should be on the ${sku.labelSide}`,
      });
    }
    if (m.barcode === null) {
      out.push({ code: "barcode_unreadable", verdict: "review", detail: "Label found but the barcode could not be read" });
    }
  }
  return out;
}

export function judgeLayer(slots: readonly SlotMeasurement[], layer: LayerPattern, pallet: PalletSize): Finding[] {
  const out: Finding[] = [];
  for (const s of slots) {
    const planned = layer.slots[s.slot - 1];
    if (!planned) throw new Error(`Slot ${s.slot} is not in ${layer.name}`);
    if (!s.present) {
      out.push({ code: "case_missing", verdict: "fail", detail: `Slot ${s.slot} is empty`, slot: s.slot });
      continue;
    }
    const shift = Math.hypot(s.dxMm, s.dyMm);
    check(out, "case_shifted", shift, LIMITS.slotShiftMm, (lim) =>
      `Slot ${s.slot}: case ${overLimit(shift, lim)} mm from its planned spot (limit ${lim} mm)`, s.slot);
    check(out, "case_rotated", Math.abs(s.rotationDeg), LIMITS.slotRotationDeg, (lim) =>
      `Slot ${s.slot}: case turned ${overLimit(Math.abs(s.rotationDeg), lim, 1)}° (limit ${lim}°)`, s.slot);
    const over = overhangMm(placedBounds(planned, s.dxMm, s.dyMm, s.rotationDeg), pallet);
    check(out, "overhang", over, LIMITS.overhangMm, (lim) =>
      `Slot ${s.slot}: ${overLimit(over, lim)} mm past the pallet edge (limit ${lim} mm)`, s.slot);
  }
  return out;
}

export function judgePallet(leanDeg: number, outerCases: number, labelsFacingOut: number): Finding[] {
  const out: Finding[] = [];
  check(out, "pallet_lean", Math.abs(leanDeg), LIMITS.leanDeg, (lim) =>
    `Stack leans ${overLimit(Math.abs(leanDeg), lim, 1)}° (limit ${lim}°)`);
  const inward = outerCases - labelsFacingOut;
  if (inward > 0) {
    out.push({
      code: "label_not_facing_out",
      verdict: "fail",
      detail: `${inward} outer ${inward === 1 ? "case has its" : "cases have their"} label facing in`,
    });
  }
  return out;
}

/** Plain-language names for each finding, used on the dashboard. */
export const FINDING_LABELS: Record<FindingCode, string> = {
  tape_off_center: "Tape off the seam",
  tape_crooked: "Tape crooked",
  top_bulging: "Top bulging",
  size_mismatch: "Wrong size",
  label_missing: "Label missing",
  barcode_unreadable: "Barcode unreadable",
  label_wrong_side: "Label on wrong side",
  damage: "Looks damaged",
  case_missing: "Case missing",
  case_shifted: "Case shifted",
  case_rotated: "Case turned",
  overhang: "Overhang",
  label_not_facing_out: "Label facing in",
  pallet_lean: "Pallet leaning",
};
