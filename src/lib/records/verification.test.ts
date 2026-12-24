import { describe, expect, it } from "vitest";
import type { LineCheck } from "./types";
import { faceOf, layerCount, stepLabel, verification, verificationSteps } from "./verification";

let n = 0;
const check = (over: Partial<LineCheck>): LineCheck => ({
  id: `c${++n}`,
  kind: "layer",
  verdict: "pass",
  capturedAt: `2026-12-20T10:${String(n).padStart(2, "0")}:00Z`,
  palletId: "p1",
  layer: null,
  summary: "",
  findings: [],
  casesFound: 4,
  hasPhoto: true,
  hasOverlay: true,
  sample: false,
  details: {},
  ...over,
});
const layer = (l: number, verdict: LineCheck["verdict"] = "pass", at?: string) => check({ kind: "layer", layer: l, verdict, ...(at ? { capturedAt: at } : {}) });
const side = (face: string, verdict: LineCheck["verdict"] = "pass") => check({ kind: "pallet", verdict, details: { side: face } });

describe("verificationSteps", () => {
  it("building: each layer from the bottom up, then the four sides", () => {
    const steps = verificationSteps("build", 3).map((s) => stepLabel(s, "build"));
    expect(steps).toEqual(["Layer 1 from above", "Layer 2 from above", "Layer 3 from above", "Front", "Right side", "Back", "Left side"]);
  });

  it("breaking down: the four sides first, then the layers from the top down", () => {
    const steps = verificationSteps("breakdown", 3);
    expect(steps.slice(0, 4).map((s) => s.kind)).toEqual(["pallet", "pallet", "pallet", "pallet"]);
    expect(steps.slice(4)).toEqual([
      { kind: "layer", layer: 3 },
      { kind: "layer", layer: 2 },
      { kind: "layer", layer: 1 },
    ]);
  });
});

describe("verification", () => {
  const pallet = { flow: "build" as const, layersPlanned: 3 };

  it("is verified once every step passed", () => {
    const v = verification(pallet, [layer(1), layer(2), layer(3), side("front"), side("right"), side("back"), side("left")]);
    expect(v).toMatchObject({ name: "Pallet Build Verification", done: 7, total: 7, complete: true, result: "verified" });
  });

  it("has no result until every step is in, but shows the worst so far", () => {
    const v = verification(pallet, [layer(1), layer(2, "review")]);
    expect(v).toMatchObject({ done: 2, total: 7, complete: false, verdict: "review", result: null });
    expect(v.steps[2].checkId).toBeNull();
  });

  it("is rejected when any step failed", () => {
    const v = verification(pallet, [layer(1), layer(2), layer(3), side("front"), side("right", "fail"), side("back"), side("left")]);
    expect(v.result).toBe("rejected");
  });

  it("counts the newest photo of a step: a retake replaces a failed one", () => {
    const first = layer(1, "fail", "2026-12-20T09:00:00Z");
    const retake = layer(1, "pass", "2026-12-20T09:05:00Z");
    const v = verification(pallet, [retake, first]);
    expect(v.steps[0]).toMatchObject({ checkId: retake.id, verdict: "pass" });
  });

  it("ignores case checks and side photos saved without a side", () => {
    const v = verification(pallet, [check({ kind: "case" }), check({ kind: "pallet" })]);
    expect(v.done).toBe(0);
  });

  it("covers extra layers if more were photographed than planned, and 3 when none were planned", () => {
    expect(layerCount({ layersPlanned: 2 }, [{ layer: 4 }])).toBe(4);
    expect(layerCount({ layersPlanned: null }, [])).toBe(3);
  });

  it("calls the breakdown sequence an Inbound Pallet Audit", () => {
    expect(verification({ flow: "breakdown", layersPlanned: 2 }, []).name).toBe("Inbound Pallet Audit");
  });
});

describe("faceOf", () => {
  it("reads a known side from a side photo only", () => {
    expect(faceOf({ kind: "pallet", details: { side: "left" } })).toBe("left");
    expect(faceOf({ kind: "pallet", details: { side: "top" } })).toBeNull();
    expect(faceOf({ kind: "layer", details: { side: "left" } })).toBeNull();
  });
});
