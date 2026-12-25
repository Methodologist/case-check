import { describe, expect, it } from "vitest";
import { confirmedOf, fullyConfirmed, partsOf, share, statusOf, tallyAccuracy, withAnswer, type Confirmed } from "./confirm";

const AT = "2026-12-24T10:00:00.000Z";

describe("check confirmations", () => {
  it("finds the parts that ran, or the whole result for older checks", () => {
    expect(partsOf({ alignment: "pass", damage: "fail" }, "fail")).toEqual([
      { part: "alignment", verdict: "pass" },
      { part: "damage", verdict: "fail" },
    ]);
    expect(partsOf({ alignment: null, damage: "review" }, "review")).toEqual([{ part: "damage", verdict: "review" }]);
    expect(partsOf(undefined, "pass")).toEqual([{ part: "result", verdict: "pass" }]);
    expect(partsOf({ alignment: null, damage: null }, "pass")).toEqual([{ part: "result", verdict: "pass" }]);
  });

  it("records, replaces and takes back an answer", () => {
    const parts = partsOf({ alignment: "review", damage: "pass" }, "review");
    const one = withAnswer(null, parts, "alignment", "wrong", AT);
    expect(one).toEqual({ at: AT, parts: { alignment: { answer: "wrong", verdict: "review" } } });
    const two = withAnswer(one, parts, "damage", "right", AT);
    expect(fullyConfirmed(two, parts)).toBe(true);
    expect(withAnswer(two, parts, "alignment", "right", AT)?.parts.alignment).toEqual({ answer: "right", verdict: "review" });
    expect(withAnswer(one, parts, "alignment", null, AT)).toBeNull();
  });

  it("shows an answer as out of date once a re-check changes the result", () => {
    const c: Confirmed = { at: AT, parts: { damage: { answer: "right", verdict: "review" } } };
    expect(statusOf(c, { part: "damage", verdict: "review" })).toBe("right");
    expect(statusOf(c, { part: "damage", verdict: "pass" })).toBe("stale");
    expect(statusOf(c, { part: "alignment", verdict: "pass" })).toBeNull();
    expect(fullyConfirmed(c, [{ part: "damage", verdict: "pass" }])).toBe(false);
  });

  it("ignores a saved value in the wrong shape", () => {
    expect(confirmedOf(null)).toBeNull();
    expect(confirmedOf({ at: AT, parts: { damage: { answer: "maybe", verdict: "pass" } } })).toBeNull();
  });

  it("counts caught, missed, false alarms and clear passes per part", () => {
    const row = (checks: Record<string, string>, confirmed: Confirmed | null) => ({ verdict: "review" as const, checks, confirmed });
    const ans = (parts: Confirmed["parts"]): Confirmed => ({ at: AT, parts });
    const a = tallyAccuracy(
      [
        row({ alignment: "review", damage: "pass" }, ans({ alignment: { answer: "wrong", verdict: "review" }, damage: { answer: "right", verdict: "pass" } })),
        row({ alignment: "pass", damage: "fail" }, ans({ alignment: { answer: "wrong", verdict: "pass" }, damage: { answer: "right", verdict: "fail" } })),
        row({ alignment: "fail", damage: "pass" }, ans({ alignment: { answer: "right", verdict: "fail" }, damage: { answer: "right", verdict: "review" } })),
        row({ alignment: "pass", damage: "pass" }, null),
      ],
      10,
    );
    expect(a.confirmedChecks).toBe(3);
    expect(a.totalChecks).toBe(10);
    expect(a.parts).toEqual([
      { part: "alignment", tally: { caught: 1, missed: 1, falseAlarm: 1, clearPass: 0, stale: 0 } },
      { part: "damage", tally: { caught: 1, missed: 0, falseAlarm: 0, clearPass: 1, stale: 1 } },
    ]);
  });

  it("rounds shares and has none of nothing", () => {
    expect(share(2, 3)).toBe(67);
    expect(share(0, 0)).toBeNull();
  });
});
