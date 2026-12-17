import { describe, expect, it } from "vitest";
import { buildSample, outerSlots, seededRandom } from "./sample";
import { sampleSource } from "../records/sample-source";
import { summarize } from "./summary";
import { combine } from "./judge";
import type { CaseCheck, LayerCheck } from "./types";

describe("seededRandom", () => {
  it("repeats for the same seed and stays in [0, 1)", () => {
    const a = seededRandom(7);
    const b = seededRandom(7);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
  });
});

describe("buildSample", () => {
  const data = buildSample();
  const cases = data.results.filter((r): r is CaseCheck => r.kind === "case");
  const layers = data.results.filter((r): r is LayerCheck => r.kind === "layer");

  it("is the same every time", () => {
    expect(buildSample()).toEqual(data);
  });

  it("is marked as sample data with no photos", () => {
    expect(data.results.every((r) => r.sample && r.photo === null)).toBe(true);
  });

  it("builds two finished pallets and one in progress", () => {
    expect(data.pallets.map((p) => p.finishedAt !== null)).toEqual([true, true, false]);
    expect(data.results.filter((r) => r.kind === "pallet")).toHaveLength(2);
  });

  it("stacks only cases that did not fail, one per slot", () => {
    const placed = cases.filter((c) => c.placedAt);
    expect(placed.every((c) => c.verdict !== "fail")).toBe(true);
    expect(cases.filter((c) => !c.placedAt).every((c) => c.verdict === "fail")).toBe(true);
    const keys = placed.map((c) => `${c.palletId}/${c.placedAt!.layer}/${c.placedAt!.slot}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(placed.filter((c) => c.palletId === "P-1003")).toHaveLength(24);
  });

  it("links each layer's slots to the cases placed there", () => {
    const byId = new Map(cases.map((c) => [c.id, c]));
    for (const l of layers) {
      for (const s of l.slots) {
        expect(byId.get(s.caseId!)?.placedAt).toEqual({ layer: l.layer, slot: s.slot });
      }
    }
  });

  it("verdicts agree with their findings", () => {
    for (const r of data.results) expect(r.verdict).toBe(combine(r.findings));
  });

  it("includes some failures, so the dashboard has something to show", () => {
    const s = summarize(data.results);
    expect(s.fail).toBeGreaterThan(0);
    expect(s.byReason.length).toBeGreaterThan(2);
  });

  it("times run forward", () => {
    const times = data.results.map((r) => r.capturedAt);
    expect(times).toEqual(times.toSorted());
  });
});

describe("outerSlots", () => {
  it("leaves out the one case in the middle of each layer", () => {
    const { pattern } = buildSample();
    expect(outerSlots(pattern.layers[0].slots)).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10]);
    expect(outerSlots(pattern.layers[1].slots)).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 10]);
  });
});

describe("sampleSource", () => {
  it("lists newest first, filters, and labels every pallet as built", async () => {
    const source = sampleSource();
    const all = await source.listChecks();
    expect(all[0].capturedAt >= all[all.length - 1].capturedAt).toBe(true);
    const failedLayers = await source.listChecks({ kind: "layer", verdict: "fail" });
    expect(failedLayers.every((c) => c.kind === "layer" && c.verdict === "fail")).toBe(true);
    expect(await source.getCheck("nope")).toBeNull();
    expect(await source.listChecks({ palletId: "P-1" })).toEqual([]);
    expect((await source.listPallets()).every((p) => p.flow === "build" && p.label === p.id)).toBe(true);
    expect(all.every((c) => c.sample)).toBe(true);
  });
});

describe("summarize", () => {
  it("handles no results", () => {
    expect(summarize([]).passRate).toBeNull();
  });
});
