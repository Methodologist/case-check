import { describe, expect, it } from "vitest";
import { sampleSource } from "../records/sample-source";
import type { LineCheck, LinePallet, LineSource } from "../records/types";
import { summarize } from "../results/summary";
import { buildSample } from "../results/sample";
import { findPallet, getCheck, lineSummary, listChecks, listPallets, MAX_LIST, palletReport, problemsByHour } from "./tools";

const data = buildSample();
const source = sampleSource(data);
const times = data.results.map((r) => r.capturedAt).toSorted();
const middle = times[Math.floor(times.length / 2)];

/** A small in-memory source with one pallet of each flow, as real saved checks look. */
function realLike(): LineSource {
  const pallets: LinePallet[] = [
    { id: "11111111-1111-4111-8111-aaaaaaaaaaaa", label: "OUT-7", flow: "build", patternId: null, layersPlanned: 2, startedAt: "2026-12-15T08:00:00.000Z", finishedAt: null, archivedAt: null, size: null, sessionId: null },
    { id: "22222222-2222-4222-8222-bbbbbbbbbbbb", label: "IN-3", flow: "breakdown", patternId: null, layersPlanned: 2, startedAt: "2026-12-15T09:00:00.000Z", finishedAt: "2026-12-15T09:30:00.000Z", archivedAt: null, size: null, sessionId: null },
  ];
  const check = (id: string, kind: LineCheck["kind"], verdict: LineCheck["verdict"], at: string, palletId: string | null, layer: number | null): LineCheck => ({
    id,
    kind,
    verdict,
    capturedAt: at,
    palletId,
    layer,
    summary: "",
    findings: verdict === "pass" ? [] : [{ code: kind === "layer" ? "case_shifted" : "damage", verdict, detail: "x", ...(kind === "layer" ? { slot: 3 } : {}) }],
    casesFound: 1,
    hasPhoto: true,
    hasOverlay: true,
    sample: false,
    details: {},
  });
  const checks = [
    check("c1", "case", "pass", "2026-12-15T08:05:00.000Z", pallets[0].id, null),
    check("c2", "layer", "fail", "2026-12-15T08:10:00.000Z", pallets[0].id, 1),
    check("c3", "pallet", "review", "2026-12-15T09:01:00.000Z", pallets[1].id, null),
    check("c4", "layer", "pass", "2026-12-15T09:05:00.000Z", pallets[1].id, 2),
    check("c5", "case", "fail", "2026-12-15T09:06:00.000Z", pallets[1].id, null),
    check("c6", "case", "pass", "2026-12-15T10:00:00.000Z", null, null),
  ].toSorted((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  return {
    isSample: false,
    listChecks: async (f = {}) => checks.filter((c) => (!f.kind || c.kind === f.kind) && (!f.palletId || c.palletId === f.palletId)),
    getCheck: async (id) => checks.find((c) => c.id === id) ?? null,
    listPallets: async () => pallets,
    getPallet: async (id) => pallets.find((p) => p.id === id) ?? null,
  };
}

describe("lineSummary", () => {
  it("matches the dashboard's own summary over all data, and says it is sample data", async () => {
    const s = await lineSummary(source);
    const expected = summarize(data.results);
    expect(s.sample).toBe(true);
    expect([s.total, s.pass, s.fail, s.review]).toEqual([expected.total, expected.pass, expected.fail, expected.review]);
    expect(s.byReason).toEqual(expected.byReason);
    expect(s.dataAvailable).toEqual({ first: times[0], last: times[times.length - 1] });
  });

  it("splits cleanly at a time: before + after = all", async () => {
    const before = await lineSummary(source, { to: middle });
    const after = await lineSummary(source, { from: middle });
    expect(before.total + after.total).toBe(data.results.length);
    expect(before.total).toBeGreaterThan(0);
    expect(after.total).toBeGreaterThan(0);
  });

  it("returns zeros, not an error, for a time with no data", async () => {
    const s = await lineSummary(source, { from: "2020-01-01T00:00:00Z", to: "2020-01-02T00:00:00Z" });
    expect(s.total).toBe(0);
    expect(s.passRate).toBeNull();
    expect(s.matched).toBeNull();
    expect(s.dataAvailable).not.toBeNull(); // so the assistant can say which times do have data
  });

  it("rejects dates it cannot read, and backwards ranges", async () => {
    await expect(lineSummary(source, { from: "last night" })).rejects.toThrow(/not a valid/);
    await expect(lineSummary(source, { from: times[5], to: times[1] })).rejects.toThrow(/before/);
  });

  it("counts by stage, naming stages by each pallet's flow", async () => {
    const s = await lineSummary(realLike());
    expect(s.sample).toBe(false);
    expect(s.byStage).toEqual({
      "case before stacking": { checks: 1, fail: 0, review: 0 },
      "layer after placing": { checks: 1, fail: 1, review: 0 },
      "incoming pallet": { checks: 1, fail: 0, review: 1 },
      "layer before picking": { checks: 1, fail: 0, review: 0 },
      "case after picking": { checks: 1, fail: 1, review: 0 },
      case: { checks: 1, fail: 0, review: 0 },
    });
    expect(s.palletsTouched).toBe(2);
  });
});

describe("listChecks", () => {
  it("filters by finding code, and every returned check has that finding", async () => {
    const all = data.results.filter((r) => r.findings.some((f) => f.code === "tape_off_center"));
    const res = await listChecks(source, { finding: "tape_off_center", limit: MAX_LIST });
    expect(res.matched).toBe(all.length);
    expect(res.checks.every((c) => c.findings.some((f) => f.code === "tape_off_center"))).toBe(true);
  });

  it("lists newest first and caps the number returned", async () => {
    const res = await listChecks(source, { limit: 1000 });
    expect(res.returned).toBe(Math.min(MAX_LIST, data.results.length));
    const shown = res.checks.map((c) => c.capturedAt);
    expect(shown).toEqual(shown.toSorted().toReversed());
  });

  it("combines filters, finding the pallet by its label", async () => {
    const res = await listChecks(source, { kind: "case", verdict: "fail", pallet: "P-1001", limit: MAX_LIST });
    const expected = data.results.filter((r) => r.kind === "case" && r.verdict === "fail" && r.palletId === "P-1001");
    expect(res.matched).toBe(expected.length);
    await expect(listChecks(source, { pallet: "P-9999" })).rejects.toThrow(/No pallet/);
  });
});

describe("getCheck", () => {
  it("returns the saved check with its stage and pallet, or null for an unknown id", async () => {
    const first = data.results[0];
    const got = await getCheck(source, first.id);
    expect(got?.check.id).toBe(first.id);
    expect(got?.check.stage).toBe(first.kind === "case" ? "case before stacking" : first.kind === "layer" ? "layer after placing" : "finished pallet");
    expect(await getCheck(source, "no-such-check")).toBeNull();
  });
});

describe("pallets", () => {
  it("finds a pallet by id or by label, ignoring case", async () => {
    const real = realLike();
    expect((await findPallet(real, "in-3"))?.flow).toBe("breakdown");
    expect((await findPallet(real, "11111111-1111-4111-8111-aaaaaaaaaaaa"))?.label).toBe("OUT-7");
    expect(await findPallet(real, "nope")).toBeNull();
  });

  it("lists every pallet with its counts", async () => {
    const res = await listPallets(source);
    expect(res.pallets.map((p) => p.id).toSorted()).toEqual(data.pallets.map((p) => p.id).toSorted());
    const checks = res.pallets.reduce((n, p) => n + p.checks, 0);
    expect(checks).toBe(data.results.filter((r) => r.palletId).length);
  });

  it("accounts for every check of a pallet once, in layers or with the others", async () => {
    const report = await palletReport(source, "P-1001");
    expect(report).not.toBeNull();
    const inLayers = report!.layers.flatMap((l) => l.checks.map((c) => c.id));
    const ids = [...inLayers, ...report!.otherChecks.map((c) => c.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(data.results.filter((r) => r.palletId === "P-1001").length);
  });

  it("orders a broken-down pallet's checks as they happen: incoming pallet first, cases last", async () => {
    const report = await palletReport(realLike(), "IN-3");
    expect(report!.otherChecks.map((c) => c.stage)).toEqual(["incoming pallet", "case after picking"]);
    expect(report!.layers).toEqual([
      { layer: 2, checks: [expect.objectContaining({ id: "c4", stage: "layer before picking" })], slotProblems: [] },
    ]);
  });

  it("lists slot problems from a layer check", async () => {
    const report = await palletReport(realLike(), "OUT-7");
    expect(report!.layers[0].slotProblems).toEqual([expect.objectContaining({ slot: 3, code: "case_shifted" })]);
  });

  it("returns null for an unknown pallet", async () => {
    expect(await palletReport(source, "P-9999")).toBeNull();
  });
});

describe("problemsByHour", () => {
  it("puts every check in exactly one hour", async () => {
    const res = await problemsByHour(source);
    const counted = res.hours.reduce((n, h) => n + h.checks, 0);
    const fails = res.hours.reduce((n, h) => n + h.fail, 0);
    expect(counted).toBe(data.results.length);
    expect(fails).toBe(data.results.filter((r) => r.verdict === "fail").length);
    expect(res.hours.every((h) => h.hourStart.endsWith(":00:00Z"))).toBe(true);
  });
});
