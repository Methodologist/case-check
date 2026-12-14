import { describe, expect, it } from "vitest";
import { bucketChecks, type DashboardRow, parseRange, rangeStart, summarizeChecks } from "./stats";

const row = (over: Partial<DashboardRow>): DashboardRow => ({
  id: "x",
  captured_at: "2026-12-13T12:00:00Z",
  kind: "pallet",
  layer: null,
  verdict: "pass",
  summary: "",
  cases_found: 5,
  findings: [],
  overlay_key: null,
  photo_key: null,
  model_ms: 400,
  ...over,
});

describe("summarizeChecks", () => {
  it("counts verdicts, cases and the pass rate", () => {
    const s = summarizeChecks([row({}), row({ verdict: "fail", cases_found: 3 }), row({ verdict: "review" }), row({})]);
    expect(s).toMatchObject({ total: 4, pass: 2, review: 1, fail: 1, passRate: 0.5, casesInspected: 18 });
  });

  it("has no pass rate and no time with no checks", () => {
    const s = summarizeChecks([]);
    expect(s.passRate).toBeNull();
    expect(s.medianModelMs).toBeNull();
    expect(s.reasons).toEqual([]);
    expect(s.byKind).toEqual([]);
  });

  it("counts each problem once per check, most common first, and ignores unknown codes", () => {
    const s = summarizeChecks([
      row({ verdict: "fail", findings: [{ code: "case_rotated", verdict: "fail" }, { code: "case_rotated", verdict: "review" }] }),
      row({ verdict: "fail", findings: [{ code: "case_rotated", verdict: "fail" }, { code: "case_shifted", verdict: "fail" }] }),
      row({ verdict: "review", findings: [{ code: "not_a_code" as never, verdict: "review" }] }),
      row({ findings: null }),
    ]);
    expect(s.reasons).toEqual([
      { code: "case_rotated", label: "Case turned", count: 2 },
      { code: "case_shifted", label: "Case shifted", count: 1 },
    ]);
  });

  it("takes the median model time and skips missing or odd values", () => {
    const s = summarizeChecks([row({ model_ms: 300 }), row({ model_ms: 500 }), row({ model_ms: 900 }), row({ model_ms: null }), row({ model_ms: "fast" })]);
    expect(s.medianModelMs).toBe(500);
    expect(summarizeChecks([row({ model_ms: 300 }), row({ model_ms: 500 })]).medianModelMs).toBe(400);
  });

  it("gives a pass rate per check type, only for types with checks", () => {
    const s = summarizeChecks([row({ kind: "case" }), row({ kind: "case", verdict: "fail" }), row({ kind: "pallet" })]);
    expect(s.byKind).toEqual([
      { kind: "case", total: 2, pass: 1, passRate: 0.5 },
      { kind: "pallet", total: 1, pass: 1, passRate: 1 },
    ]);
  });
});

describe("bucketChecks", () => {
  const now = new Date("2026-12-13T19:30:00Z");

  it("has one bucket per day across the range, empty ones included, oldest first", () => {
    const b = bucketChecks([], "7d", now);
    expect(b.map((x) => x.key)).toEqual([
      "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13",
    ]);
    expect(b.every((x) => x.pass + x.review + x.fail === 0)).toBe(true);
  });

  it("puts each check in its day by verdict and leaves out checks outside the range", () => {
    const b = bucketChecks(
      [
        { captured_at: "2026-12-13T19:00:00Z", verdict: "fail" },
        { captured_at: "2026-12-13T08:00:00Z", verdict: "pass" },
        { captured_at: "2026-12-12T10:00:00Z", verdict: "review" },
        { captured_at: "2026-11-01T10:00:00Z", verdict: "pass" },
        { captured_at: "2026-12-14T10:00:00Z", verdict: "pass" },
      ],
      "7d",
      now,
    );
    expect(b.at(-1)).toEqual({ key: "2026-12-13", pass: 1, review: 0, fail: 1 });
    expect(b.at(-2)).toEqual({ key: "2026-12-12", pass: 0, review: 1, fail: 0 });
    expect(b.reduce((n, x) => n + x.pass + x.review + x.fail, 0)).toBe(3);
  });

  it("follows the viewer's own day, not UTC's", () => {
    // 00:30 UTC on the 13th is 19:30 on the 12th five hours behind UTC.
    const rows = [{ captured_at: "2026-12-13T00:30:00Z", verdict: "pass" as const }];
    expect(bucketChecks(rows, "7d", now).find((x) => x.pass)?.key).toBe("2026-12-13");
    expect(bucketChecks(rows, "7d", now, () => 300).find((x) => x.pass)?.key).toBe("2026-12-12");
  });

  it("uses hours for the 24-hour range", () => {
    const b = bucketChecks([{ captured_at: "2026-12-13T19:10:00Z", verdict: "review" }], "24h", now);
    expect(b).toHaveLength(25);
    expect(b.at(-1)).toEqual({ key: "2026-12-13T19", pass: 0, review: 1, fail: 0 });
  });
});

describe("ranges", () => {
  it("falls back to 7 days for anything unknown", () => {
    expect(parseRange("30d")).toBe("30d");
    expect(parseRange("1y")).toBe("7d");
    expect(parseRange(["24h"])).toBe("7d");
  });

  it("starts the range the right number of hours before now", () => {
    expect(rangeStart("24h", new Date("2026-12-13T19:30:00Z"))).toBe("2026-12-12T19:30:00.000Z");
  });
});
