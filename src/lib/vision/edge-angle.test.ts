import { describe, expect, it } from "vitest";
import { edgeAngle, MIN_EDGE_STRENGTH, toGray, type MaskPixels } from "./edge-angle";
import { rectAtAngle } from "./measure";

const SIZE = 200;

/** A bright case turned `deg` on a dark floor, with dark print lines running along it. */
function turnedCase(deg: number): Float32Array {
  const g = new Float32Array(SIZE * SIZE);
  const t = (deg * Math.PI) / 180;
  const at = (x: number, y: number) => {
    // Coordinates along and across the case, from its centre.
    const u = (x - 100) * Math.cos(t) + (y - 100) * Math.sin(t);
    const v = -(x - 100) * Math.sin(t) + (y - 100) * Math.cos(t);
    const inCase = Math.abs(u) < 70 && Math.abs(v) < 50;
    const print = inCase && Math.abs(v) < 30 && ((Math.floor(v) % 8) + 8) % 8 < 2;
    return !inCase ? 40 : print ? 90 : 200;
  };
  // 4 x 4 samples per pixel, as a camera's pixels average the light falling on them.
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += at(x + (i + 0.5) / 4, y + (j + 0.5) / 4);
      g[y * SIZE + x] = sum / 16;
    }
  }
  return g;
}

const wholeImage = (): MaskPixels => ({ on: new Uint8Array(SIZE * SIZE).fill(1), x0: 0, y0: 0, w: SIZE, h: SIZE });

describe("edgeAngle", () => {
  it.each([0, 7, -12, 30, 44])("reads a case turned %d°", (deg) => {
    const a = edgeAngle(turnedCase(deg), SIZE, SIZE, wholeImage())!;
    expect(a.deg).toBeCloseTo(deg, 0);
    expect(a.strength).toBeGreaterThan(0.5);
  });

  it("treats a quarter turn as the same direction", () => {
    expect(edgeAngle(turnedCase(97), SIZE, SIZE, wholeImage())!.deg).toBeCloseTo(7, 0);
  });

  it("gives low strength when edges run every which way", () => {
    // A ring: edges in every direction, so none dominates.
    const g = new Float32Array(SIZE * SIZE);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) g[y * SIZE + x] = Math.hypot(x - 100, y - 100) < 60 ? 200 : 40;
    expect(edgeAngle(g, SIZE, SIZE, wholeImage())!.strength).toBeLessThan(MIN_EDGE_STRENGTH);
  });

  it("only looks inside the mask", () => {
    // Mask covering only an upright patch inside a case turned 20°: the patch's print still says 20°.
    const m: MaskPixels = { on: new Uint8Array(60 * 40).fill(1), x0: 70, y0: 80, w: 60, h: 40 };
    expect(edgeAngle(turnedCase(20), SIZE, SIZE, m)!.deg).toBeCloseTo(20, 0);
    expect(edgeAngle(turnedCase(20), SIZE, SIZE, { ...m, on: new Uint8Array(60 * 40) })).toBeNull();
  });

  it("converts RGBA to grey", () => {
    const g = toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1);
    expect(g[0]).toBeCloseTo(255, 3);
    expect(g[1]).toBe(0);
  });
});

describe("rectAtAngle", () => {
  it("wraps points with sides at the given angle", () => {
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 0, y: 4 }];
    const r = rectAtAngle(pts, 0)!;
    expect([r.width, r.height, r.center.x, r.center.y]).toEqual([10, 4, 5, 2]);
    const t = rectAtAngle(pts, 90)!;
    expect(t.width).toBeCloseTo(4, 9);
    expect(t.height).toBeCloseTo(10, 9);
  });
});
