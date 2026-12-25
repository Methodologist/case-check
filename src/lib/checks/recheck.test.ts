import { describe, expect, it } from "vitest";
import type { Finding, Verdict } from "@/lib/results/types";
import type { LineCheck } from "@/lib/records/types";
import { applyRecheck, matchCases, recheckInput, sameFindings, type RecheckInput, photosToRecheck } from "./recheck";

const AT = "2026-12-21T12:00:00.000Z";
const box = (i: number) => ({ x: (i % 2) * 0.5, y: Math.floor(i / 2) * 0.5, w: 0.48, h: 0.48 });
const damage = (i: number, verdict: "review" | "fail" = "review"): Finding => ({ code: "damage", verdict, detail: `Case 2-${i + 1}: damage model score 0.5`, area: box(i) });
const gap: Finding = { code: "case_shifted", verdict: "review", detail: "Cases 2-3 and 2-4 aren't flush: 5.0% of a case width between their fronts (limit 4%)" };

const saved = (verdict: Verdict, findings: Finding[], vs: (Verdict | null)[], alignment: Verdict | null) => ({
  verdict,
  summary: "Alignment: 2 neighbouring pairs of fronts checked in 2 rows; all flush. Damage: 4 cases checked; 1 may be damaged (2-1)",
  findings,
  details: {
    sharpness: 90,
    checks: { alignment, damage: "review" },
    damageScores: [0.5, 0.1, 0.1, 0.1],
    layout: { aspect: 1, cases: vs.map((v, i) => ({ ...box(i), v, name: `2-${i + 1}` })) },
  } as Record<string, unknown>,
});
const clean: RecheckInput = { verdict: "pass", summary: "Damage: 4 cases checked, none look damaged", findings: [], cases: ["pass", "pass", "pass", "pass"], scores: [0.1, 0.1, 0.1, 0.1], model: "m" };
const cases = (c: { details: Record<string, unknown> }) => (c.details.layout as { cases: { v: Verdict | null }[] }).cases.map((k) => k.v);

describe("applyRecheck", () => {
  it("clears a false damage flag from the verdict, the findings, the summary and the case", () => {
    const next = applyRecheck(saved("review", [damage(0)], ["review", "pass", "pass", "pass"], "pass"), clean, AT)!;
    expect(next).toMatchObject({ verdict: "pass", findings: [] });
    expect(next.summary).toBe("Alignment: 2 neighbouring pairs of fronts checked in 2 rows; all flush. Damage: 4 cases checked, none look damaged");
    expect(cases(next)).toEqual(["pass", "pass", "pass", "pass"]);
    expect(next.details.sharpness).toBe(90);
  });

  it("leaves the alignment result alone, on the check and on each case", () => {
    const next = applyRecheck(saved("review", [gap, damage(0), damage(2)], ["review", "pass", "review", "review"], "review"), clean, AT)!;
    expect(next).toMatchObject({ verdict: "review", findings: [gap] });
    expect(cases(next)).toEqual(["pass", "pass", "review", "review"]);
  });

  it("puts new damage in, and keeps the result it replaces", () => {
    const next = applyRecheck(saved("pass", [], ["pass", "pass", "pass", null], "pass"), { ...clean, verdict: "fail", findings: [damage(1, "fail")], cases: ["pass", "fail", "pass", null] }, AT, false)!;
    expect(next.verdict).toBe("fail");
    expect(cases(next)).toEqual(["pass", "fail", "pass", null]);
    expect(next.details.rechecks).toEqual([{ at: AT, drawn: false, was: { verdict: "pass", findings: [], scores: [0.5, 0.1, 0.1, 0.1] } }]);
  });

  it("replaces the barcode list only when codes were read again, never changing the verdict", () => {
    const old = saved("pass", [], ["pass", "pass", "pass", "pass"], "pass");
    old.details.codes = [{ format: "ITF14", text: "A", case: "2-1" }];
    const codes = [{ format: "QRCode", text: "B", case: "2-2" }];
    const read = applyRecheck(old, { ...clean, codes, codesNote: null }, AT)!;
    expect(read.details).toMatchObject({ codes, codesNote: null, codesUnread: [] });
    expect(read.verdict).toBe("pass");
    expect(applyRecheck(old, clean, AT)!.details.codes).toEqual(old.details.codes);
    expect(applyRecheck(old, { ...clean, codes: null, codesNote: "failed" }, AT)!.details).toMatchObject({ codes: null, codesNote: "failed" });
    expect(recheckInput.safeParse({ ...clean, codes: [{ format: "QRCode", text: "x".repeat(301), case: null }] }).success).toBe(false);
  });

  it("notes when the picture drawn again leaves the alignment out", () => {
    const old = saved("review", [damage(0)], ["review", "pass", "pass", "pass"], "pass");
    const entry = (drawn: boolean, alignment: boolean) => (applyRecheck(old, clean, AT, drawn, alignment)!.details.rechecks as Record<string, unknown>[])[0];
    expect(entry(true, false)).toMatchObject({ drawn: true, alignment: false });
    expect(entry(true, true)).not.toHaveProperty("alignment");
    expect(entry(false, false)).not.toHaveProperty("alignment"); // no picture drawn, nothing to say of it
  });

  it("works out the alignment result of a check saved before the two were kept apart", () => {
    const old = (findings: Finding[], verdict: Verdict) => ({ verdict, summary: "Damage: 1 may be damaged", findings, details: {} });
    expect(applyRecheck(old([damage(0)], "review"), { ...clean, cases: [] }, AT)).toMatchObject({ verdict: "pass", summary: "Damage: 4 cases checked, none look damaged" });
    expect(applyRecheck(old([gap, damage(0, "fail")], "fail"), { ...clean, cases: [] }, AT)?.verdict).toBe("review");
    expect(applyRecheck(old([gap], "review"), { ...clean, cases: [] }, AT)?.verdict).toBe("review");
  });

  it("refuses a result for another number of cases, or with anything but damage in it", () => {
    expect(applyRecheck(saved("pass", [], ["pass", "pass", "pass", "pass"], "pass"), { ...clean, cases: ["pass"] }, AT)).toBeNull();
    expect(recheckInput.safeParse(clean).success).toBe(true);
    expect(recheckInput.safeParse({ ...clean, findings: [gap] }).success).toBe(false);
  });
});

describe("applyRecheck with the alignment checked again", () => {
  const details = { basis: "relative" as const, markers: [3], sharpness: 120, measurement: null, note: null, orientationNote: null };
  const aligned = (verdict: Verdict, findings: Finding[], vs: (Verdict | null)[], slots: (number | null)[] = [null, null, null, null]) => ({
    verdict,
    summary: verdict === "pass" ? "Alignment: 4 cases checked; all flush" : "Alignment: 1 pair of fronts not flush",
    findings,
    cases: vs,
    slots,
    details,
  });

  it("clears an alignment problem the current rules no longer find, on the check and on each case", () => {
    const old = saved("review", [gap, damage(0)], ["review", "pass", "review", "review"], "review");
    const next = applyRecheck(old, { ...clean, alignment: aligned("pass", [], ["pass", "pass", "pass", "pass"]) }, AT)!;
    expect(next).toMatchObject({ verdict: "pass", findings: [], summary: "Alignment: 4 cases checked; all flush. Damage: 4 cases checked, none look damaged" });
    expect(cases(next)).toEqual(["pass", "pass", "pass", "pass"]);
    expect(next.details).toMatchObject({ checks: { alignment: "pass", damage: "pass" }, sharpness: 120, markers: [3], basis: "relative" });
  });

  it("puts a new alignment problem in, with each case's slot as found now", () => {
    const old = saved("pass", [], ["pass", "pass", "pass", "pass"], "pass");
    const next = applyRecheck(old, { ...clean, alignment: aligned("review", [gap], ["pass", "pass", "review", "review"], [1, 2, 3, null]) }, AT)!;
    expect(next).toMatchObject({ verdict: "review", findings: [gap] });
    expect(cases(next)).toEqual(["pass", "pass", "review", "review"]);
    const slots = (next.details.layout as { cases: { slot?: number }[] }).cases.map((k) => k.slot);
    expect(slots).toEqual([1, 2, 3, undefined]);
  });

  it("keeps the whole result it replaces", () => {
    const old = saved("review", [gap, damage(0)], ["review", "pass", "review", "review"], "review");
    const next = applyRecheck(old, { ...clean, alignment: aligned("pass", [], ["pass", "pass", "pass", "pass"]) }, AT, false)!;
    expect(next.details.rechecks).toEqual([
      { at: AT, drawn: false, both: true, was: { verdict: "review", alignment: "review", findings: [gap, damage(0)], scores: [0.5, 0.1, 0.1, 0.1] } },
    ]);
  });

  it("refuses an alignment result for another number of cases, or with damage in it", () => {
    const old = saved("pass", [], ["pass", "pass", "pass", "pass"], "pass");
    expect(applyRecheck(old, { ...clean, alignment: aligned("pass", [], ["pass", "pass"], [null, null]) }, AT)).toBeNull();
    expect(recheckInput.safeParse({ ...clean, alignment: aligned("pass", [], ["pass", "pass", "pass", "pass"]) }).success).toBe(true);
    expect(recheckInput.safeParse({ ...clean, alignment: aligned("review", [damage(0)], ["pass", "pass", "pass", "pass"]) }).success).toBe(false);
  });
});

describe("matchCases", () => {
  const layout = { aspect: 1, cases: [0, 1, 2].map((i) => ({ ...box(i), v: null })) };
  it("pairs each case with the saved one in the same place, whatever the order", () => {
    expect(matchCases(layout, [box(2), { ...box(0), x: 0.02 }, box(1)])).toEqual([2, 0, 1]);
  });
  it("gives up rather than guess", () => {
    expect(matchCases(layout, [box(0), box(1)])).toBeNull(); // one not found this time
    expect(matchCases(layout, [box(0), box(1), box(3)])).toBeNull(); // one somewhere else
    expect(matchCases(layout, [box(0), box(1), box(1)])).toBeNull(); // two on the same one
  });
});

describe("sameFindings", () => {
  it("compares what was found on which cases, not the exact measurement", () => {
    expect(sameFindings([gap], [{ ...gap, detail: gap.detail.replace("5.0", "5.3") }])).toBe(true);
    expect(sameFindings([gap], [{ ...gap, verdict: "fail" }])).toBe(false);
    expect(sameFindings([gap], [])).toBe(false);
  });
});

describe("photosToRecheck order", () => {
  const photo = (id: string, at: string) => ({ id, kind: "layer", verdict: "pass", capturedAt: at, palletId: "p", layer: 1, summary: "", findings: [], casesFound: 1, hasPhoto: true, hasOverlay: false, sample: false, details: {} }) as LineCheck;
  // Newest first, as the checks are read.
  const checks = [photo("retake-1", "2026-12-23T10:09:00Z"), photo("case", "2026-12-23T10:05:00Z"), photo("step-2", "2026-12-23T10:02:00Z"), photo("step-1-old", "2026-12-23T10:01:00Z")];

  it("goes through a pallet's steps in order, a retake at its own step, then the rest oldest first", () => {
    expect(photosToRecheck(checks, ["retake-1", "step-2", null]).map((p) => p.id)).toEqual(["retake-1", "step-2", "step-1-old", "case"]);
  });

  it("goes oldest first with no steps to follow", () => {
    expect(photosToRecheck(checks).map((p) => p.id)).toEqual(["step-1-old", "step-2", "case", "retake-1"]);
  });
});
