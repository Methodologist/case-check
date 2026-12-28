import { describe, expect, it } from "vitest";
import type { Carton, CartonResult } from "@/lib/vision/carton-model";
import { frontRect } from "@/lib/vision/case-shape";
import { layerTops } from "./photo-check";

// A case 100 px wide whose face split took a tape edge at x = 140 for a crease: the "front" is the
// 60 px right of it.
const outline = Array.from({ length: 101 }, (_, k) => [
  { x: 100 + k, y: 100 },
  { x: 100 + k, y: 200 },
]).flat();
const taped: Carton = {
  box: [100, 100, 200, 200],
  score: 0.95,
  mask: new Uint8Array(4),
  outline: { points: outline, areaPx: 10000 },
  edge: null,
  faces: { left: 100, right: 200, crease: 140, side: "left", front: [140, 200] },
  frontEdge: null,
  damage: null,
};
const result: CartonResult = {
  model: "carton-seg-v1",
  width: 400,
  height: 300,
  letterbox: { scale: 1, padX: 0, padY: 0, width: 400, height: 300 },
  maskSize: { width: 160, height: 160 },
  cartons: [taped],
  ms: 1,
  damage: { status: "skipped" },
};
const across = (c: Carton) => {
  const r = frontRect(c)!.rect;
  return Math.min(r.width, r.height); // the case is square: its short side is across the tape
};

describe("layerTops", () => {
  it("draws a taped case from above whole, not cut at the tape", () => {
    expect(across(taped)).toBeLessThan(70); // as the face split left it
    const [top] = layerTops(result).cartons;
    expect(top.faces).toMatchObject({ crease: null, side: null, front: [100, 200] });
    expect(across(top)).toBeGreaterThanOrEqual(99);
  });

  it("leaves a case with no faces found as it was", () => {
    const plain = { ...taped, faces: null };
    expect(layerTops({ ...result, cartons: [plain] }).cartons[0]).toEqual(plain);
  });
});
