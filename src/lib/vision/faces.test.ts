import { describe, expect, it } from "vitest";
import type { Box } from "./carton-seg";
import type { MaskPixels } from "./edge-angle";
import { FACE_GAP, faceAlignment, frontMask, splitFaces, type FaceSplit } from "./faces";

const W = 200, H = 120;

/**
 * Grey picture of one case on a white background: a front face (shade 170) from x=40 to 140 and,
 * optionally, a darker side face (110) from 140 to 170. Print: short dark bars on the front.
 */
function caseImage(side: boolean): Float32Array {
  const g = new Float32Array(W * H).fill(250);
  for (let y = 20; y < 100; y++) {
    for (let x = 40; x < (side ? 170 : 140); x++) g[y * W + x] = x < 140 ? 170 : 110;
    // Printed text: short vertical strokes on the front, a few rows tall (not full height).
    if (y > 50 && y < 58) for (const x of [70, 74, 78, 82]) g[y * W + x] = 60;
  }
  return g;
}

const maskFor = (x0: number, x1: number): MaskPixels => {
  const w = x1 - x0, h = 80;
  return { on: new Uint8Array(w * h).fill(1), x0, y0: 20, w, h };
};

describe("splitFaces", () => {
  it("finds the outer edges of a case showing only its front, and no crease in its print", () => {
    const f = splitFaces(caseImage(false), W, H, maskFor(40, 140))!;
    expect(f.crease).toBeNull();
    expect(f.left).toBeCloseTo(40, -0.5);
    expect(f.right).toBeCloseTo(140, -0.5);
    expect(f.front).toEqual([f.left, f.right]);
  });

  it("finds a narrow side face, close to the case's edge", () => {
    // A slightly turned case: side face 8 px of a 108 px case (about 8% of its front).
    const g = new Float32Array(W * H).fill(250);
    for (let y = 20; y < 100; y++) for (let x = 40; x < 148; x++) g[y * W + x] = x < 140 ? 170 : 110;
    const f = splitFaces(g, W, H, maskFor(40, 148))!;
    expect(f.crease).toBeCloseTo(140, -0.5);
    expect(f.side).toBe("right");
  });

  it("splits front and side at the crease", () => {
    const f = splitFaces(caseImage(true), W, H, maskFor(40, 170))!;
    expect(f.crease).not.toBeNull();
    expect(f.crease!).toBeCloseTo(140, -0.5);
    expect(f.side).toBe("right");
    expect(f.front[1]).toBe(f.crease);
  });

  /** A white label (shade 240) on the front, covering most of the case's height. */
  const withLabel = (g: Float32Array, x0: number, x1: number, y0 = 28, y1 = 92) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g[y * W + x] = 240;
    return g;
  };

  it("doesn't take a tall label's edges for a crease", () => {
    for (const [x0, x1] of [[60, 95], [52, 80], [100, 130]]) {
      const f = splitFaces(withLabel(caseImage(false), x0, x1), W, H, maskFor(40, 140))!;
      expect(f.crease, `label ${x0}-${x1}`).toBeNull();
      expect(f.left).toBeCloseTo(40, -0.5);
      expect(f.right).toBeCloseTo(140, -0.5);
    }
  });

  it("still finds the crease of a case with a label on its front", () => {
    const f = splitFaces(withLabel(caseImage(true), 60, 95), W, H, maskFor(40, 170))!;
    expect(f.crease).toBeCloseTo(140, -0.5);
    expect(f.side).toBe("right");
  });

  it("still finds a narrow side face next to a label", () => {
    const g = new Float32Array(W * H).fill(250);
    for (let y = 20; y < 100; y++) for (let x = 40; x < 148; x++) g[y * W + x] = x < 140 ? 170 : 110;
    const f = splitFaces(withLabel(g, 100, 130), W, H, maskFor(40, 148))!;
    expect(f.crease).toBeCloseTo(140, -0.5);
    expect(f.side).toBe("right");
  });

  it("doesn't take the seam to the next case for a narrow side face", () => {
    // Front (170) up to a dark seam (100) at x=136-137, then the next case's front (175).
    const g = new Float32Array(W * H).fill(250);
    for (let y = 20; y < 100; y++) for (let x = 40; x < 160; x++) g[y * W + x] = x < 136 ? 170 : x < 138 ? 100 : 175;
    const f = splitFaces(g, W, H, maskFor(40, 140))!;
    expect(f.crease).toBeNull();
  });

  it("leaves a case too small to measure gaps on unsplit", () => {
    // 40 px across: edges found to about ±2 px are ±5% of it, past the 4% gap limit.
    const g = new Float32Array(W * H).fill(250);
    for (let y = 20; y < 100; y++) for (let x = 40; x < 80; x++) g[y * W + x] = x < 70 ? 170 : 110;
    expect(splitFaces(g, W, H, maskFor(40, 80))).toBeNull();
  });

  it("keeps only the front's columns for its own edge angle", () => {
    const m = maskFor(40, 170);
    const f = splitFaces(caseImage(true), W, H, m)!;
    const front = frontMask(m, f);
    expect(front.on[10 * m.w + 5]).toBe(1); // x = 45: front
    expect(front.on[10 * m.w + 120]).toBe(0); // x = 160: side
  });
});

describe("faceAlignment", () => {
  const face = (left: number, right: number, crease: number | null = null, side: FaceSplit["side"] = null): FaceSplit => ({
    left,
    right,
    crease,
    side,
    front: side === "left" ? [crease!, right] : side === "right" ? [left, crease!] : [left, right],
  });
  const box = (x0: number, x1: number, y0: number, y1: number): Box => [x0, y0, x1, y1];

  it("passes fronts that touch", () => {
    const al = faceAlignment(
      [
        { box: box(0, 100, 0, 60), faces: face(0, 100) },
        { box: box(100, 200, 0, 60), faces: face(100, 200) },
        { box: box(0, 100, 60, 120), faces: face(0, 100) },
      ],
      200,
    );
    expect(al.rows).toEqual([[0, 1], [2]]);
    expect(al.gaps).toHaveLength(1);
    expect(al.gaps[0]).toMatchObject({ a: 0, b: 1, gapPx: 0, verdict: "pass", sideShowing: false });
    expect(al.flares).toEqual([]);
  });

  it("leaves out detections the model isn't confident are cases", () => {
    // A low-confidence strip (a pallet deck) between two cases would otherwise make two gaps.
    const al = faceAlignment(
      [
        { box: box(0, 100, 0, 60), faces: face(0, 100), score: 0.9 },
        { box: box(120, 140, 0, 60), faces: face(120, 140), score: 0.45 },
        { box: box(100, 200, 0, 60), faces: face(100, 200), score: 0.9 },
      ],
      200,
    );
    expect(al.rows).toEqual([[0, 2]]);
    expect(al.gaps).toHaveLength(1);
    expect(al.gaps[0]).toMatchObject({ a: 0, b: 2, verdict: "pass" });
  });

  it("flags an end case that flares out: no gap between fronts, but its outer side shows", () => {
    // Camera on the centre line (x = 150). The right-hand case shows its outer right side: 24 px
    // against a 100 px front, though the fronts touch.
    const al = faceAlignment(
      [
        { box: box(0, 100, 0, 60), faces: face(0, 100) },
        { box: box(100, 224, 0, 60), faces: face(100, 224, 200, "right") },
      ],
      300,
    );
    expect(al.gaps[0].verdict).toBe("pass");
    expect(al.flares).toHaveLength(1);
    expect(al.flares[0]).toMatchObject({ index: 1, side: "right", verdict: "fail" });
    expect(al.flares[0].share).toBeCloseTo(0.24, 9);
  });

  it("can't judge an end case wholly past the centre line: the camera may have seen round it", () => {
    // Photo 100 px wide, so the camera is at x = 50. This case lies wholly to its right and its left
    // side shows: a camera off to the case's left sees that side even when the case is square.
    const al = faceAlignment([{ box: box(60, 160, 0, 60), faces: face(60, 160, 66, "left") }], 100);
    expect(al.flares).toEqual([]);
    expect(al.unclear).toEqual([0]);
  });

  it("flags a side face showing between neighbours and a plain gap", () => {
    const al = faceAlignment(
      [
        { box: box(0, 100, 0, 60), faces: face(0, 100) },
        { box: box(100, 220, 0, 60), faces: face(100, 220, 125, "left") }, // turned: its left side shows
        { box: box(226, 326, 0, 60), faces: face(226, 326) }, // 6 px gap: 6% of a 100 px front
      ],
      330,
    );
    const [g1, g2] = al.gaps;
    expect(g1).toMatchObject({ a: 0, b: 1, gapPx: 25, sideShowing: true, verdict: "fail" });
    expect(g2.gapPx).toBe(6);
    expect(g2.share).toBeGreaterThan(FACE_GAP.review);
    expect(g2.verdict).toBe("review");
  });

  it("leaves out cases whose faces weren't found", () => {
    const al = faceAlignment(
      [
        { box: box(0, 100, 0, 60), faces: null },
        { box: box(100, 200, 0, 60), faces: face(100, 200) },
      ],
      200,
    );
    expect(al.gaps).toEqual([]);
  });
});
