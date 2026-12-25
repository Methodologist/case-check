import { describe, expect, it } from "vitest";
import type { LineCheck, LinePallet } from "../records/types";
import { buildShiftReport, byPosition, lastHours, renderShiftReport, timeline } from "./shift";

const check = (id: string, at: string, over: Partial<LineCheck> = {}): LineCheck => ({
  id,
  kind: "case",
  verdict: "pass",
  capturedAt: at,
  palletId: null,
  layer: null,
  summary: "ok",
  findings: [],
  casesFound: 1,
  hasPhoto: true,
  hasOverlay: false,
  sample: false,
  details: {},
  ...over,
});

const pallets: LinePallet[] = [
  { id: "p1", label: "OUT-7", flow: "build", patternId: null, layersPlanned: null, startedAt: "2026-12-15T06:00:00.000Z", finishedAt: "2026-12-15T07:00:00.000Z", archivedAt: null, size: null, sessionId: null },
  { id: "p2", label: "IN-3", flow: "breakdown", patternId: null, layersPlanned: null, startedAt: "2026-12-15T06:30:00.000Z", finishedAt: null, archivedAt: null, size: null, sessionId: null },
];

const checks: LineCheck[] = [
  check("a", "2026-12-15T06:10:00.000Z", { palletId: "p1" }),
  check("b", "2026-12-15T06:20:00.000Z", {
    palletId: "p1",
    kind: "layer",
    layer: 1,
    verdict: "fail",
    findings: [{ code: "case_missing", verdict: "fail", detail: "Slot 3: no case", slot: 3 }],
  }),
  check("c", "2026-12-15T06:40:00.000Z", { palletId: "p2", kind: "pallet", verdict: "review", findings: [{ code: "damage", verdict: "review", detail: "Dent on side B" }] }),
  check("d", "2026-12-15T06:50:00.000Z", { verdict: "fail", findings: [{ code: "damage", verdict: "fail", detail: "Corner crushed" }] }),
  // Outside the window.
  check("e", "2026-12-15T09:00:00.000Z", { verdict: "fail" }),
];

const window = { from: "2026-12-15T06:00:00.000Z", to: "2026-12-15T08:00:00.000Z" };

describe("buildShiftReport", () => {
  const r = buildShiftReport(checks, pallets, window);

  it("counts only the window", () => {
    expect(r).toMatchObject({ total: 4, pass: 1, review: 1, fail: 2, passRate: 0.25 });
  });

  it("groups by stage in line order, building before breaking down", () => {
    expect(r.byStage.map((s) => s.stage)).toEqual(["case before stacking", "layer after placing", "incoming pallet", "case"]);
  });

  it("ranks reasons and pallets by trouble", () => {
    expect(r.topReasons[0]).toMatchObject({ code: "damage", count: 2 });
    expect(r.pallets.map((p) => [p.label, p.fail, p.review, p.finished])).toEqual([
      ["OUT-7", 1, 0, true],
      ["IN-3", 0, 1, false],
    ]);
  });

  it("lists failures in time order with their first reason, capped", () => {
    expect(r.problems.map((p) => [p.id, p.pallet, p.reason])).toEqual([
      ["b", "OUT-7", "Slot 3: no case"],
      ["d", null, "Corner crushed"],
    ]);
    const capped = buildShiftReport(checks, pallets, window, { maxProblems: 1 });
    expect(capped.problems).toHaveLength(1);
    expect(capped.moreProblems).toBe(1);
  });
});

describe("renderShiftReport", () => {
  it("writes the counts, pallets and failures into the email", () => {
    const e = renderShiftReport(buildShiftReport(checks, pallets, window, { alerts: { sent: 1, grouped: 1, failed: 0 } }), "https://example.test");
    expect(e.subject).toBe("Shift report: 4 checks, 2 failed, 1 to review");
    expect(e.text).toContain("4 checks: 1 passed, 1 to review, 2 failed (pass rate 25%).");
    expect(e.text).toContain("- OUT-7 (built, finished): 2 checks, 1 failed, 0 to review");
    expect(e.text).toContain("layer after placing, OUT-7 layer 1: Slot 3: no case");
    expect(e.text).toContain("Alert emails: 1 sent, 1 held into a later email, 0 not delivered.");
    expect(e.html).toContain("https://example.test/checks/b");
  });

  it("says none for an empty shift", () => {
    const e = renderShiftReport(buildShiftReport([], [], window), "https://example.test");
    expect(e.text).toContain("0 checks: 0 passed, 0 to review, 0 failed (pass rate n/a).");
    expect(e.text).toContain("Failures:\n- none");
  });
});

describe("lastHours", () => {
  it("ends at the current minute", () => {
    expect(lastHours(8, Date.parse("2026-12-15T14:30:45.000Z"))).toEqual({ from: "2026-12-15T06:30:00.000Z", to: "2026-12-15T14:30:00.000Z" });
  });
});

describe("shift report charts", () => {
  const r = buildShiftReport(checks, pallets, window);

  it("buckets the window by hour, empty hours included", () => {
    expect(r.timeline.unit).toBe("hour");
    expect(r.timeline.buckets).toEqual([
      { start: "2026-12-15T06:00:00.000Z", pass: 1, review: 1, fail: 2 },
      { start: "2026-12-15T07:00:00.000Z", pass: 0, review: 0, fail: 0 },
    ]);
  });

  it("buckets by day past two days, starting on a whole day", () => {
    const t = timeline(
      [{ capturedAt: "2026-12-12T23:30:00.000Z", verdict: "fail" }, { capturedAt: "2026-12-14T01:00:00.000Z", verdict: "pass" }],
      Date.parse("2026-12-12T12:00:00.000Z"),
      Date.parse("2026-12-15T12:00:00.000Z"),
    );
    expect(t.unit).toBe("day");
    expect(t.buckets.map((b) => [b.start.slice(0, 10), b.pass, b.fail])).toEqual([
      ["2026-12-12", 0, 1],
      ["2026-12-13", 0, 0],
      ["2026-12-14", 1, 0],
      ["2026-12-15", 0, 0],
    ]);
  });

  it("splits by stage into pass, review and fail", () => {
    expect(r.byStage.find((s) => s.stage === "layer after placing")).toEqual({ stage: "layer after placing", checks: 1, pass: 0, review: 0, fail: 1 });
  });

  it("lists layers in order, then the sides, leaving out cases and sides saved without one", () => {
    const at = "2026-12-15T06:00:00.000Z";
    const rows = byPosition([
      check("1", at, { kind: "pallet", details: { side: "back" }, verdict: "review" }),
      check("2", at, { kind: "layer", layer: 2 }),
      check("3", at, { kind: "pallet", details: { side: "front" } }),
      check("4", at, { kind: "layer", layer: 1, verdict: "fail" }),
      check("5", at, { kind: "pallet" }),
      check("6", at),
    ]);
    expect(rows).toEqual([
      { position: "Layer 1", pass: 0, review: 0, fail: 1 },
      { position: "Layer 2", pass: 1, review: 0, fail: 0 },
      { position: "Front", pass: 1, review: 0, fail: 0 },
      { position: "Back", pass: 0, review: 1, fail: 0 },
    ]);
  });

  it("gives each pallet its checks in the order they were taken", () => {
    expect(r.pallets.find((p) => p.id === "p1")?.marks).toEqual([
      { id: "a", verdict: "pass", label: "Case" },
      { id: "b", verdict: "fail", label: "Layer 1" },
    ]);
  });
});
