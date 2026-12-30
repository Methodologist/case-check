import { describe, expect, it } from "vitest";
import type { Quad } from "@/lib/checks/codes";
import type { CartonResult } from "./carton-model";
import { INPUT_SIZE } from "./carton-seg";
import { edgeAngle } from "./edge-angle";
import { labelExtent, withoutLabels } from "./labels";

/**
 * A case turned 3° on a dark floor, seen straight on, with a QR-like label stuck on square to the picture
 * (like a crooked label, or the sample labels pasted onto photos): the label's edges outvote the case's.
 */
function scene() {
  const N = INPUT_SIZE;
  const gray = new Uint8ClampedArray(N * N).fill(60);
  const t = (3 * Math.PI) / 180;
  const [cx, cy, hw, hh] = [300, 320, 150, 90];
  const inCase = (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    return Math.abs(dx * Math.cos(t) + dy * Math.sin(t)) <= hw && Math.abs(-dx * Math.sin(t) + dy * Math.cos(t)) <= hh;
  };
  // Cardboard with a seam down the middle and a strip of tape across it, both square to the case, as on a
  // real case. Drawn smooth (4 x 4 samples a pixel), as a camera sees an edge: hard steps would read as square.
  const shadeAt = (x: number, y: number) => {
    if (!inCase(x, y)) return 60;
    const dx = x - cx, dy = y - cy;
    const u = dx * Math.cos(t) + dy * Math.sin(t), v = -dx * Math.sin(t) + dy * Math.cos(t);
    if (Math.abs(u) < 2) return 95; // the seam
    if (Math.abs(v) < 18 && u > 20 && u < 90) return 175; // the tape
    return 140;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) sum += shadeAt(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4);
      gray[y * N + x] = Math.round(sum / 16);
    }
  }
  // The label: white, with a checker of black squares inside a thin white margin.
  const [lx0, ly0, lx1, ly1] = [170, 260, 250, 360];
  for (let y = ly0; y < ly1; y++) {
    for (let x = lx0; x < lx1; x++) {
      const inside = x >= lx0 + 4 && x < lx1 - 4 && y >= ly0 + 4 && y < ly1 - 20;
      gray[y * N + x] = inside && (Math.floor((x - lx0) / 6) + Math.floor((y - ly0) / 6)) % 2 ? 20 : 235;
    }
  }
  const grid = 160;
  const mask = new Uint8Array(grid * grid);
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) if (inCase((gx + 0.5) * 4, (gy + 0.5) * 4)) mask[gy * grid + gx] = 1;
  const box: [number, number, number, number] = [140, 220, 460, 420];
  const result = {
    model: "test",
    width: N,
    height: N,
    letterbox: { scale: 1, padX: 0, padY: 0, width: N, height: N },
    maskSize: { width: grid, height: grid },
    cartons: [{ box, score: 0.95, mask, outline: { points: [], areaPx: 0 }, edge: null, faces: null, frontEdge: null, damage: null }],
    gray,
    ms: 0,
    damage: { status: "skipped" },
  } as unknown as CartonResult;
  const label: Quad = [[lx0 / N, ly0 / N], [lx1 / N, ly0 / N], [lx1 / N, ly1 / N], [lx0 / N, ly1 / N]];
  // Only the code's own square, as a reader or finder reports it: the paper reaches past it (its margin, and
  // the space for text under it).
  const code: Quad = [[(lx0 + 4) / N, (ly0 + 4) / N], [(lx1 - 4) / N, (ly0 + 4) / N], [(lx1 - 4) / N, (ly1 - 20) / N], [(lx0 + 4) / N, (ly1 - 20) / N]];
  // The whole case's mask at full resolution, as the worker measures it.
  const on = new Uint8Array((box[2] - box[0]) * (box[3] - box[1]));
  for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) on[(y - box[1]) * (box[2] - box[0]) + (x - box[0])] = mask[Math.floor(y / 4) * grid + Math.floor(x / 4)];
  const px = { on, x0: box[0], y0: box[1], w: box[2] - box[0], h: box[3] - box[1] };
  return { result, label, code, gray: Float32Array.from(gray), px };
}

describe("withoutLabels", () => {
  it("measures a labelled case's angle from the case, not the label", () => {
    const { result, label, gray, px } = scene();
    const before = edgeAngle(gray, INPUT_SIZE, INPUT_SIZE, px)!;
    const after = withoutLabels(result, [label]).cartons[0].edge!;
    expect(Math.abs(Math.abs(before.deg) - 3)).toBeGreaterThan(1); // the label pulls it towards square
    expect(Math.abs(Math.abs(after.deg) - 3)).toBeLessThan(0.5);
  });

  it("doesn't take the label's edge for a crease or for the case's edge", () => {
    const { result, label } = scene();
    const faces = withoutLabels(result, [label]).cartons[0].faces!;
    expect(faces.crease).toBeNull();
    expect(faces.left).toBeLessThan(160); // the case's own left edge (about 150), not the label's (170)
    expect(faces.right).toBeGreaterThan(440);
  });

  it("follows the label's paper out from the code, so the paper's edges are left out too", () => {
    const { result, code, gray } = scene();
    const [x0, y0, x1, y1] = labelExtent(gray, INPUT_SIZE, [173, 263, 247, 341], [140, 220, 460, 420], 140);
    expect([x0, y0]).toEqual([170, 260]); // the label's own corner
    expect(x1).toBeGreaterThanOrEqual(249);
    expect(y1).toBeGreaterThanOrEqual(359); // past the code, to the paper's bottom edge
    expect(y1).toBeLessThan(366); // and no further onto the cardboard
    const fixed = withoutLabels(result, [code]).cartons[0];
    expect(Math.abs(Math.abs(fixed.edge!.deg) - 3)).toBeLessThan(0.5);
    expect(fixed.faces!.crease).toBeNull();
  });

  it("doesn't grow a code printed straight on the cardboard", () => {
    const gray = new Float32Array(INPUT_SIZE * INPUT_SIZE).fill(140);
    expect(labelExtent(gray, INPUT_SIZE, [200, 200, 240, 240], [100, 100, 400, 400], 140)).toEqual([200, 200, 240, 240]);
  });

  it("leaves the label out of the case's damage score", () => {
    const { result, code } = scene();
    // The damage model saw the case framed whole (box 140-460 x 220-420 into 224 square), and lit up on the
    // label's checker, as it can on print it takes for a tear.
    const crop = { x: 140, y: 220, w: 320, h: 200 };
    const fit = { scale: 224 / 320, padX: 0, padY: 42 };
    const centre = (k: number) => ({ x: ((k % 7) + 0.5) * 32 / fit.scale + crop.x, y: ((Math.floor(k / 7) + 0.5) * 32 - fit.padY) / fit.scale + crop.y });
    const onLabel = (k: number) => { const p = centre(k); return p.x >= 170 && p.x <= 250 && p.y >= 260 && p.y <= 360; };
    const cam = Float32Array.from({ length: 49 }, (_, k) => (onLabel(k) ? 30 : -1));
    expect(cam.filter((v) => v > 0).length).toBeGreaterThan(0);
    const score = 1 / (1 + Math.exp(-cam.reduce((a, b) => a + b, 0) / 49));
    const damage = { score, lowest: score, cam, camSize: 7, crop, fit };
    const withDamage = { ...result, cartons: [{ ...result.cartons[0], damage }] };
    const after = withoutLabels(withDamage, [code]).cartons[0].damage!;
    expect(score).toBeGreaterThan(0.5); // would be called damaged
    expect(after.score).toBeCloseTo(1 / (1 + Math.exp(1)), 5); // the cardboard alone: intact
    expect(Math.max(...after.cam)).toBeCloseTo(-1);
  });

  it("leaves cases without a label, and photos without labels, as they were", () => {
    const { result, label } = scene();
    expect(withoutLabels(result, [])).toBe(result);
    const far: Quad = [[0.9, 0.9], [0.95, 0.9], [0.95, 0.95], [0.9, 0.95]];
    expect(withoutLabels(result, [far]).cartons[0]).toBe(result.cartons[0]);
    expect(withoutLabels({ ...result, gray: undefined }, [label]).cartons[0]).toBe(result.cartons[0]);
  });
});
