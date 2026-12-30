import { describe, expect, it } from "vitest";
import { bigEnough, DAMAGE_INPUT, damageAt, damageCrop, damageSpot, damageWithout, fitCrop, heatAt, mirrorCam, mirrorPlanes, sigmoid, STEADY_VIEWS, steadyCrops, type CartonDamage } from "./damage";

describe("damageCrop", () => {
  it("adds a 3% margin round the box", () => {
    expect(damageCrop([100, 200, 300, 300], 1000, 1000)).toEqual({ x: 94, y: 197, w: 212, h: 106 });
  });

  it("stays inside the photo", () => {
    expect(damageCrop([0, 10, 500, 400], 510, 405)).toEqual({ x: 0, y: 0, w: 510, h: 405 });
  });

  it("skips cases too small in the photo to judge", () => {
    expect(bigEnough(damageCrop([0, 0, 40, 200], 1000, 1000))).toBe(false);
    expect(bigEnough(damageCrop([0, 0, 80, 200], 1000, 1000))).toBe(true);
  });
});

describe("fitCrop", () => {
  it("fits the long side and centres the short one", () => {
    expect(fitCrop({ x: 0, y: 0, w: 448, h: 224 })).toEqual({ scale: 0.5, padX: 0, padY: 56, width: 224, height: 112 });
  });
});

describe("damageAt", () => {
  // A 2x2 heatmap over a 448 x 448 crop at (100, 100): damage in the top-left quarter only.
  const d: CartonDamage = {
    score: 0.5,
    lowest: 0.5,
    cam: Float32Array.from([4, -4, -4, -4]),
    camSize: 2,
    crop: { x: 100, y: 100, w: 448, h: 448 },
    fit: { scale: DAMAGE_INPUT / 448, padX: 0, padY: 0 },
  };

  it("reads each cell at its centre", () => {
    expect(damageAt(d, { x: 100 + 112, y: 100 + 112 })).toBeCloseTo(sigmoid(4));
    expect(damageAt(d, { x: 100 + 336, y: 100 + 336 })).toBeCloseTo(sigmoid(-4));
  });

  it("blends smoothly between cells", () => {
    expect(damageAt(d, { x: 100 + 224, y: 100 + 112 })).toBeCloseTo(0.5);
  });

  it("reads nothing outside the crop", () => {
    expect(damageAt(d, { x: 50, y: 50 })).toBe(0);
  });
});

describe("damage model file", () => {
  it("is the one the build copies into public/", async () => {
    const { readFileSync } = await import("node:fs");
    const { DAMAGE_MODEL_NAME } = await import("./carton-model");
    expect(readFileSync("scripts/copy-model-assets.mjs", "utf8")).toContain(`const DAMAGE_MODEL = "${DAMAGE_MODEL_NAME}";`);
  });
});

describe("heatAt", () => {
  const sure: CartonDamage = {
    score: 1,
    lowest: 1,
    cam: Float32Array.from([12, 6, 6, -3]),
    camSize: 2,
    crop: { x: 0, y: 0, w: 224, h: 224 },
    fit: { scale: 1, padX: 0, padY: 0 },
  };

  it("shows the case's strongest area most, even when the whole case reads damaged", () => {
    expect(heatAt(sure, { x: 56, y: 56 }, 0.35)).toBeCloseTo(1);
    expect(heatAt(sure, { x: 168, y: 56 }, 0.35)).toBeCloseTo(0.6);
  });

  it("leaves areas under the review level clear", () => {
    expect(heatAt(sure, { x: 168, y: 168 }, 0.35)).toBe(0);
  });
});

describe("mirroring", () => {
  it("flips each row of each plane left to right", () => {
    // Two 2x2 planes.
    expect(Array.from(mirrorPlanes(Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 2))).toEqual([2, 1, 4, 3, 6, 5, 8, 7]);
  });

  it("lines a mirrored heatmap back up with the photo", () => {
    expect(Array.from(mirrorCam(Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), 3))).toEqual([3, 2, 1, 6, 5, 4, 9, 8, 7]);
  });
});

describe("steadyCrops", () => {
  it("frames the case tighter, looser and nudged each way, clipped to the photo", () => {
    const crops = steadyCrops([100, 100, 300, 200], 1000, 800);
    expect(crops).toHaveLength(STEADY_VIEWS.length);
    expect(crops[0]).toEqual({ x: 100, y: 100, w: 200, h: 100 }); // no margin
    expect(crops[1]).toEqual({ x: 88, y: 94, w: 224, h: 112 }); // 6% margin
    expect(crops[2]).toEqual({ x: 88, y: 97, w: 212, h: 106 }); // 3% margin, 3% left
    expect(crops[5]).toEqual({ x: 94, y: 100, w: 212, h: 106 }); // 3% margin, 3% down
    expect(steadyCrops([0, 0, 200, 100], 1000, 800)[2].x).toBe(0);
  });
});

describe("damageSpot", () => {
  const box: [number, number, number, number] = [200, 100, 600, 500];
  const crop = damageCrop(box, 1000, 800);
  const fit = fitCrop(crop);
  /** A 7 x 7 heatmap that is `low` but for these cells (column, row). */
  const heat = (cells: [number, number, number][], low = -3) => {
    const cam = new Float32Array(49).fill(low);
    for (const [i, j, v] of cells) cam[j * 7 + i] = v;
    return { score: 0.8, lowest: 0.8, cam, camSize: 7, crop, fit };
  };

  it("boxes the strongest patch, in the photo's own pixels", () => {
    const s = damageSpot(heat([[0, 0, 3], [1, 0, 2.5], [6, 6, 1]]), box)!;
    // Two cells wide, one high, at the case's top left, and never past its edge. The far one isn't joined to it.
    expect(s[0]).toBe(200);
    expect(s[1]).toBe(100);
    expect(s[2]).toBeGreaterThan(290);
    expect(s[2]).toBeLessThan(330);
    expect(s[3]).toBeLessThan(170);
  });

  it("has nothing to point at on a flat heatmap", () => {
    expect(damageSpot(heat([]), box)).toBeNull();
  });
});

describe("damageWithout", () => {
  // The crop fills the model's input exactly, so each of the 7 x 7 cells is 32 photo pixels square.
  const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;
  const verdict = (cam: number[]): CartonDamage => {
    const c = Float32Array.from(cam);
    const score = sigmoid(mean(c));
    return { score, lowest: score * 0.9, cam: c, camSize: 7, crop: { x: 0, y: 0, w: 224, h: 224 }, fit: { scale: 1, padX: 0, padY: 0 } };
  };
  const box: [number, number, number, number] = [0, 0, 224, 224];
  // Intact cardboard everywhere but one cell in the middle, where a label is.
  const cam = Array.from({ length: 49 }, (_, k) => (k === 24 ? 12 : -2));
  const label: [number, number, number, number] = [100, 100, 124, 124];

  it("leaves a label's cells out of the score", () => {
    const d = verdict(cam);
    const out = damageWithout(d, box, [label]);
    expect(out.cam[24]).toBeCloseTo(-2);
    expect(out.score).toBeCloseTo(sigmoid(-2), 5);
    expect(out.score).toBeLessThan(d.score);
    expect(out.lowest).toBeLessThan(d.lowest);
    expect(out.lowest).toBeLessThanOrEqual(out.score);
    expect(d.cam[24]).toBe(12); // the case's own verdict is untouched
  });

  it("never makes a case look more damaged", () => {
    const calm = Array.from({ length: 49 }, (_, k) => (k === 24 ? -6 : 1));
    const d = verdict(calm);
    expect(damageWithout(d, box, [label])).toBe(d);
  });

  it("changes nothing without a label on the case, or with labels over most of it", () => {
    const d = verdict(cam);
    expect(damageWithout(d, box, [])).toBe(d);
    expect(damageWithout(d, box, [[0, 0, 10, 10]])).toBe(d); // no cell's centre on it
    expect(damageWithout(d, box, [[0, 0, 224, 150]])).toBe(d); // most of the case
  });

  it("counts only cells on the case", () => {
    // A label beside the case, over the margin round it: not the case's label, so not left out.
    const d = verdict(cam);
    expect(damageWithout(d, [0, 0, 90, 224], [label])).toBe(d);
  });
});
