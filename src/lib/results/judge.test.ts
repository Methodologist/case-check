import { describe, expect, it } from "vitest";
import { combine, damageFinding, judgeCase, judgeDamage, judgeLayer, judgePallet, LIMITS, overLimit } from "./judge";
import { interlockedTen, layerPattern } from "./patterns";
import { SAMPLE_SKU } from "./sample";
import type { CaseMeasurements, SlotMeasurement } from "./types";

const good: CaseMeasurements = {
  lengthMm: 400,
  widthMm: 300,
  tapeOffsetMm: 0.5,
  tapeAngleDeg: 0.2,
  bulgeMm: 1,
  labelSide: "front",
  barcode: "0001042",
  damageScore: 0.05,
};

const codes = (m: Partial<CaseMeasurements>) => judgeCase({ ...good, ...m }, SAMPLE_SKU).map((f) => [f.code, f.verdict]);

describe("judgeCase", () => {
  it("passes a good case", () => {
    expect(judgeCase(good, SAMPLE_SKU)).toEqual([]);
  });

  it("uses two levels: review, then fail", () => {
    expect(codes({ tapeOffsetMm: 5 })).toEqual([["tape_off_center", "review"]]);
    expect(codes({ tapeOffsetMm: -7 })).toEqual([["tape_off_center", "fail"]]);
  });

  it("treats a value exactly at a limit as within it", () => {
    expect(codes({ bulgeMm: LIMITS.bulgeMm.review })).toEqual([]);
    expect(codes({ bulgeMm: LIMITS.bulgeMm.fail })).toEqual([["top_bulging", "review"]]);
  });

  it("checks size against the product", () => {
    expect(codes({ widthMm: 290 })).toEqual([["size_mismatch", "review"]]);
    expect(codes({ widthMm: 284 })).toEqual([["size_mismatch", "fail"]]);
  });

  it("explains each finding with the measured value and limit", () => {
    const [f] = judgeCase({ ...good, tapeOffsetMm: 7.4 }, SAMPLE_SKU);
    expect(f.detail).toBe("Tape 7 mm off the seam (limit 6 mm)");
  });

  it("fails a missing or misplaced label, and asks for review when only the barcode is unreadable", () => {
    expect(codes({ labelSide: null, barcode: null })).toEqual([["label_missing", "fail"]]);
    expect(codes({ labelSide: "back" })).toEqual([["label_wrong_side", "fail"]]);
    expect(codes({ barcode: null })).toEqual([["barcode_unreadable", "review"]]);
  });
});

describe("judgeLayer", () => {
  const pattern = interlockedTen();
  const layer = layerPattern(pattern, 1);
  const tidy = (): SlotMeasurement[] =>
    layer.slots.map((_, i) => ({ slot: i + 1, present: true, dxMm: 0, dyMm: 0, rotationDeg: 0, caseId: null }));

  it("passes a tidy layer", () => {
    expect(judgeLayer(tidy(), layer, pattern.pallet)).toEqual([]);
  });

  it("finds an empty slot", () => {
    const s = tidy();
    s[4].present = false;
    expect(judgeLayer(s, layer, pattern.pallet)).toEqual([
      { code: "case_missing", verdict: "fail", detail: "Slot 5 is empty", slot: 5 },
    ]);
  });

  it("finds a shifted case and the overhang it causes at the pallet edge", () => {
    const s = tidy();
    s[0].dyMm = -40; // slot 1 is on the top edge; 8 mm of spare pallet, so 32 mm over
    const found = judgeLayer(s, layer, pattern.pallet).map((f) => [f.code, f.verdict, f.slot]);
    expect(found).toEqual([
      ["case_shifted", "fail", 1],
      ["overhang", "fail", 1],
    ]);
  });

  it("does not call an inward shift overhang", () => {
    const s = tidy();
    s[0].dyMm = 20;
    expect(judgeLayer(s, layer, pattern.pallet).map((f) => f.code)).toEqual(["case_shifted"]);
  });

  it("rejects a slot that isn't in the pattern", () => {
    expect(() => judgeLayer([{ ...tidy()[0], slot: 99 }], layer, pattern.pallet)).toThrow(/Slot 99/);
  });
});

describe("judgePallet", () => {
  it("flags lean and inward labels", () => {
    expect(judgePallet(0.3, 45, 45)).toEqual([]);
    expect(judgePallet(-2.5, 45, 44).map((f) => [f.code, f.verdict])).toEqual([
      ["pallet_lean", "fail"],
      ["label_not_facing_out", "fail"],
    ]);
  });
});

describe("combine", () => {
  it("takes the worst verdict", () => {
    expect(combine([])).toBe("pass");
    expect(combine([{ code: "damage", verdict: "review", detail: "" }])).toBe("review");
    expect(
      combine([
        { code: "damage", verdict: "review", detail: "" },
        { code: "overhang", verdict: "fail", detail: "" },
      ]),
    ).toBe("fail");
  });
});

describe("overLimit", () => {
  it("adds decimals only when rounding would hide that a value crossed its limit", () => {
    expect(overLimit(7.2, 6)).toBe("7");
    expect(overLimit(4.3, 4)).toBe("4.3");
    expect(overLimit(4.04, 4)).toBe("4.04");
    expect(overLimit(4.1, 4, 1)).toBe("4.1");
    expect(overLimit(0.351, 0.35, 2)).toBe("0.351");
  });

  it("never describes a flagged value as equal to its limit", () => {
    const detail = judgeCase({ ...good, bulgeMm: 4.3 }, SAMPLE_SKU)[0].detail;
    expect(detail).toBe("Top bulges 4.3 mm (limit 4 mm)");
  });
});

describe("damage check", () => {
  it("passes below the review level, asks for a look above it, rejects above the fail level", () => {
    expect(judgeDamage(0.1)).toBe("pass");
    expect(judgeDamage(LIMITS.damageScore.review)).toBe("pass");
    expect(judgeDamage(0.5)).toBe("review");
    expect(judgeDamage(0.9)).toBe("fail");
  });

  it("names the case and states the score against the limits", () => {
    expect(damageFinding(0.2, "Case 1")).toBeNull();
    expect(damageFinding(0.72, "Case 3")).toEqual({
      code: "damage",
      verdict: "fail",
      detail: "Case 3: damage model score 0.72 (review above 0.35, reject above 0.7)",
    });
    expect(damageFinding(0.4)?.detail).toBe("Damage model score 0.40 (review above 0.35, reject above 0.7)");
  });

  it("only rejects when the score holds up with the case framed differently", () => {
    expect(judgeDamage(0.9, 0.8)).toBe("fail");
    expect(judgeDamage(0.85, 0.62)).toBe("review");
    expect(judgeDamage(0.5, 0.1)).toBe("review"); // review goes by the main framing alone
    expect(damageFinding(0.85, "Case 5", 0.62)).toEqual({
      code: "damage",
      verdict: "review",
      detail:
        "Case 5: damage model score 0.85, but 0.62 with the case framed a little differently, so not rejected (review above 0.35, reject above 0.7 every way)",
    });
  });
});
