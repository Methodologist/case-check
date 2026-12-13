import { describe, expect, it } from "vitest";
import { sampleStore } from "../results/store";
import { summarize } from "../results/summary";
import { buildSample } from "../results/sample";
import { getCheck, lineSummary, listChecks, listPallets, MAX_LIST, palletReport, problemsByHour } from "./tools";

const data = buildSample();
const store = sampleStore(data);
const times = data.results.map((r) => r.capturedAt).toSorted();
const middle = times[Math.floor(times.length / 2)];

describe("lineSummary", () => {
  it("matches the dashboard's own summary over all data, and says it is sample data", async () => {
    const s = await lineSummary(store);
    const expected = summarize(data.results);
    expect(s.sample).toBe(true);
    expect([s.total, s.pass, s.fail, s.review]).toEqual([expected.total, expected.pass, expected.fail, expected.review]);
    expect(s.byReason).toEqual(expected.byReason);
    expect(s.dataAvailable).toEqual({ first: times[0], last: times[times.length - 1] });
  });

  it("splits cleanly at a time: before + after = all", async () => {
    const before = await lineSummary(store, { to: middle });
    const after = await lineSummary(store, { from: middle });
    expect(before.total + after.total).toBe(data.results.length);
    expect(before.total).toBeGreaterThan(0);
    expect(after.total).toBeGreaterThan(0);
  });

  it("returns zeros, not an error, for a time with no data", async () => {
    const s = await lineSummary(store, { from: "2020-01-01T00:00:00Z", to: "2020-01-02T00:00:00Z" });
    expect(s.total).toBe(0);
    expect(s.passRate).toBeNull();
    expect(s.matched).toBeNull();
    expect(s.dataAvailable).not.toBeNull(); // so the assistant can say which times do have data
  });

  it("rejects dates it cannot read, and backwards ranges", async () => {
    await expect(lineSummary(store, { from: "last night" })).rejects.toThrow(/not a valid/);
    await expect(lineSummary(store, { from: times[5], to: times[1] })).rejects.toThrow(/before/);
  });
});

describe("listChecks", () => {
  it("filters by finding code, and every returned check has that finding", async () => {
    const all = data.results.filter((r) => r.findings.some((f) => f.code === "tape_off_center"));
    const res = await listChecks(store, { finding: "tape_off_center", limit: MAX_LIST });
    expect(res.matched).toBe(all.length);
    expect(res.checks.every((c) => c.findings.some((f) => f.code === "tape_off_center"))).toBe(true);
  });

  it("lists newest first and caps the number returned", async () => {
    const res = await listChecks(store, { limit: 1000 });
    expect(res.returned).toBe(Math.min(MAX_LIST, data.results.length));
    const shown = res.checks.map((c) => c.capturedAt);
    expect(shown).toEqual(shown.toSorted().toReversed());
  });

  it("combines filters", async () => {
    const res = await listChecks(store, { kind: "case", verdict: "fail", palletId: "P-1001", limit: MAX_LIST });
    const expected = data.results.filter((r) => r.kind === "case" && r.verdict === "fail" && r.palletId === "P-1001");
    expect(res.matched).toBe(expected.length);
  });
});

describe("getCheck", () => {
  it("returns the full saved check, or null for an unknown id", async () => {
    const first = data.results[0];
    expect((await getCheck(store, first.id))?.check).toEqual(first);
    expect(await getCheck(store, "no-such-check")).toBeNull();
  });
});

describe("listPallets and palletReport", () => {
  it("lists every pallet with its counts", async () => {
    const res = await listPallets(store);
    expect(res.pallets.map((p) => p.id).toSorted()).toEqual(data.pallets.map((p) => p.id).toSorted());
    const checks = res.pallets.reduce((n, p) => n + p.checks, 0);
    expect(checks).toBe(data.results.filter((r) => r.palletId).length);
  });

  it("maps every stacked case to exactly one slot, and every case check is accounted for", async () => {
    const report = await palletReport(store, "P-1001");
    expect(report).not.toBeNull();
    const stacked = report!.layers.flatMap((l) => l.slots.map((s) => s.caseId));
    expect(new Set(stacked).size).toBe(stacked.length);
    const cases = data.results.filter((r) => r.kind === "case" && r.palletId === "P-1001");
    expect(stacked.length + report!.rejectedBeforeStacking.length).toBe(cases.length);
    expect(report!.unknownCaseIds).toEqual([]);
  });

  it("returns null for an unknown pallet", async () => {
    expect(await palletReport(store, "P-9999")).toBeNull();
  });
});

describe("problemsByHour", () => {
  it("puts every check in exactly one hour", async () => {
    const res = await problemsByHour(store);
    const counted = res.hours.reduce((n, h) => n + h.checks, 0);
    const fails = res.hours.reduce((n, h) => n + h.fail, 0);
    expect(counted).toBe(data.results.length);
    expect(fails).toBe(data.results.filter((r) => r.verdict === "fail").length);
    expect(res.hours.every((h) => h.hourStart.endsWith(":00:00Z"))).toBe(true);
  });
});
