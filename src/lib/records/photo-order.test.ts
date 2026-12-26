import { describe, expect, it } from "vitest";
import { inPageOrder, neighbours, pageSections } from "./photo-order";
import type { CheckKind } from "../results/types";
import type { Flow } from "./types";

const c = (id: string, kind: CheckKind) => ({ id, kind });
const report = (flow: Flow) => ({
  pallet: { flow },
  layers: [
    { layer: 1, checks: [c("L1", "layer")] },
    { layer: 2, checks: [c("L2", "layer"), c("L2b", "layer")] },
  ],
  otherChecks: [c("case", "case"), c("front", "pallet"), c("back", "pallet")],
});

describe("photo order", () => {
  it("building: cases, layers bottom up, then the finished pallet's sides", () => {
    expect(inPageOrder(report("build")).map((r) => [r.id, r.layer])).toEqual([
      ["case", null],
      ["L1", 1],
      ["L2", 2],
      ["L2b", 2],
      ["front", null],
      ["back", null],
    ]);
  });

  it("breaking down: the incoming pallet's sides, layers top down, then the cases", () => {
    expect(inPageOrder(report("breakdown")).map((r) => r.id)).toEqual(["front", "back", "L2", "L2b", "L1", "case"]);
    const { before, layers, after } = pageSections(report("breakdown"));
    expect([before.map((r) => r.id), layers.map((l) => l.layer), after.map((r) => r.id)]).toEqual([["front", "back"], [2, 1], ["case"]]);
  });

  it("finds the photo before and after, with none past either end", () => {
    const seq = inPageOrder(report("build"));
    expect(neighbours(seq, "L2")).toMatchObject({ index: 2, total: 6, prev: { id: "L1" }, next: { id: "L2b" } });
    expect(neighbours(seq, "case")).toMatchObject({ index: 0, prev: null, next: { id: "L1" } });
    expect(neighbours(seq, "back")).toMatchObject({ index: 5, prev: { id: "front" }, next: null });
    expect(neighbours(seq, "nope")).toBeNull();
  });
});
