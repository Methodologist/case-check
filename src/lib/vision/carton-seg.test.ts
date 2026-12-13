import { describe, expect, it } from "vitest";
import { decodeDetections, iou, letterbox, maskArea, maskFor, maskOutline, nms, toImageBox, toInputTensor, type Box, type Detection } from "./carton-seg";

/** Builds a fake output0 [1, 5 + k, n] from candidates given as [cx, cy, w, h, score, ...coeffs]. */
function output0(cands: number[][], nCoeffs = 2) {
  const channels = 5 + nCoeffs;
  const n = cands.length;
  const data = new Float32Array(channels * n);
  cands.forEach((c, i) => c.forEach((v, ch) => (data[ch * n + i] = v)));
  return { data, dims: [1, channels, n] };
}

const det = (box: Box, score: number, coeffs = [0, 0]): Detection => ({ box, score, coeffs: Float32Array.from(coeffs) });

describe("letterbox", () => {
  it("fits a landscape photo to the width and centres it vertically", () => {
    const lb = letterbox(1920, 1080);
    expect(lb.scale).toBeCloseTo(640 / 1920);
    expect([lb.width, lb.height, lb.padX, lb.padY]).toEqual([640, 360, 0, 140]);
  });

  it("fits a portrait photo to the height and centres it horizontally", () => {
    const lb = letterbox(3024, 4032);
    expect([lb.width, lb.height, lb.padX, lb.padY]).toEqual([480, 640, 80, 0]);
  });

  it("rejects an empty image", () => {
    expect(() => letterbox(0, 100)).toThrow();
  });
});

describe("toImageBox", () => {
  it("maps model-space boxes back to photo pixels and clips them to the photo", () => {
    const lb = letterbox(1920, 1080); // scale 1/3, padY 140
    expect(toImageBox([0, 140, 640, 500], lb, 1920, 1080)).toEqual([0, 0, 1920, 1080]);
    expect(toImageBox([100, 240, 200, 340], lb, 1920, 1080).map((v) => Math.round(v))).toEqual([300, 300, 600, 600]);
    expect(toImageBox([-10, 100, 700, 600], lb, 1920, 1080)).toEqual([0, 0, 1920, 1080]);
  });
});

describe("iou and nms", () => {
  it("measures overlap", () => {
    expect(iou([0, 0, 10, 10], [0, 0, 10, 10])).toBe(1);
    expect(iou([0, 0, 10, 10], [10, 10, 20, 20])).toBe(0);
    expect(iou([0, 0, 10, 10], [5, 0, 15, 10])).toBeCloseTo(50 / 150);
  });

  it("keeps the best of each overlapping group and every separate box", () => {
    const kept = nms([det([0, 0, 10, 10], 0.6), det([1, 0, 11, 10], 0.9), det([50, 50, 60, 60], 0.5)], 0.7);
    expect(kept.map((d) => d.score)).toEqual([0.9, 0.5]);
  });

  it("stops at the maximum count", () => {
    expect(nms([det([0, 0, 1, 1], 0.9), det([5, 5, 6, 6], 0.8)], 0.5, 1)).toHaveLength(1);
  });
});

describe("decodeDetections", () => {
  it("converts centre boxes to corners, drops low scores and duplicates, best first", () => {
    const { data, dims } = output0([
      [100, 100, 40, 20, 0.8, 1, 2],
      [101, 100, 40, 20, 0.95, 3, 4], // same carton, better score
      [300, 300, 10, 10, 0.2, 0, 0], // too unsure
      [500, 500, 20, 20, 0.5, 5, 6],
    ]);
    const dets = decodeDetections(data, dims, { minScore: 0.4, iou: 0.7 });
    expect(dets.map((d) => d.score)).toEqual([expect.closeTo(0.95), 0.5]);
    expect(dets[0].box).toEqual([81, 90, 121, 110]);
    expect(Array.from(dets[0].coeffs)).toEqual([3, 4]);
  });

  it("refuses an output of the wrong shape", () => {
    expect(() => decodeDetections(new Float32Array(10), [1, 4, 2])).toThrow(/shape/);
  });
});

describe("maskFor", () => {
  it("keeps positive prototype pixels inside the box only", () => {
    // 2 prototypes on a 4x4 grid covering 640x640 (each cell 160 px). Prototype 0 is +1 everywhere.
    const protos = new Float32Array(2 * 16);
    protos.fill(1, 0, 16);
    const inside = det([0, 0, 320, 320], 0.9, [1, 0]); // top-left 2x2 cells
    const mask = maskFor(inside, protos, [1, 2, 4, 4]);
    expect(Array.from(mask)).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(maskArea(mask)).toBe(0.25);
    expect(maskArea(maskFor(det([0, 0, 320, 320], 0.9, [-1, 0]), protos, [1, 2, 4, 4]))).toBe(0);
  });

  it("refuses prototypes that don't match the coefficients", () => {
    expect(() => maskFor(det([0, 0, 1, 1], 1, [1, 2, 3]), new Float32Array(32), [1, 2, 4, 4])).toThrow();
  });
});

describe("maskOutline", () => {
  it("places the edge between grid cells, at full resolution, and measures the area inside", () => {
    // 4x4 grid over 640x640 (cells of 160 px). Logit +1 in the left two columns, -1 in the right two:
    // sampled bilinearly, the zero crossing is halfway between the cell centres at x = 240 and 400, so x = 320.
    const protos = new Float32Array(2 * 16);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) protos[y * 4 + x] = x < 2 ? 1 : -1;
    const { points, areaPx } = maskOutline(det([0, 0, 640, 640], 0.9, [1, 0]), protos, [1, 2, 4, 4], letterbox(640, 640));
    const xs = new Set(points.filter((p) => p.y === 100.5).map((p) => p.x));
    expect(xs).toEqual(new Set([0, 320])); // left edge of the box, and the crossing
    expect(areaPx).toBe(320 * 640);
  });

  it("maps edges back to photo pixels through the letterbox", () => {
    const protos = new Float32Array(2 * 16).fill(1, 0, 16);
    const lb = letterbox(1280, 640); // scale 0.5, grey bars above and below (padY 160)
    const { points, areaPx } = maskOutline(det([0, 160, 640, 480], 0.9, [1, 0]), protos, [1, 2, 4, 4], lb);
    expect(Math.max(...points.map((p) => p.x))).toBe(1280);
    expect(Math.min(...points.map((p) => p.y))).toBe(0);
    expect(Math.max(...points.map((p) => p.y))).toBe(640);
    expect(areaPx).toBe(1280 * 640);
  });
});

describe("toInputTensor", () => {
  it("splits RGBA pixels into planar RGB from 0 to 1, ignoring alpha", () => {
    const rgba = new Uint8ClampedArray([255, 0, 51, 9, 0, 255, 102, 9, 0, 0, 0, 9, 255, 255, 255, 9]);
    const out = Array.from(toInputTensor(rgba, 2), (v) => Math.round(v * 1000) / 1000); // float32 rounding
    expect(out).toEqual([1, 0, 0, 1, 0, 1, 0, 1, 0.2, 0.4, 0, 1]);
  });
});
