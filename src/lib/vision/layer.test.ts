import { describe, expect, it } from "vitest";
import { interlockedTen, layerPattern, type Rect } from "../results/patterns";
import type { Point } from "../scale";
import type { SeenMarker } from "./aim";
import type { Box } from "./carton-seg";
import { type EdgeAngle, edgeAngle, HIST_BINS } from "./edge-angle";
import type { FaceSplit } from "./faces";
import { MIN_FILL, outlineFill } from "./measure";
import {
  analyzeLayer,
  edgeDegOnPallet,
  foldHalfTurn,
  foldQuarterTurn,
  invertHomography,
  palletCorners,
  project,
  relativeAngles,
  solveHomography,
  type Homography,
} from "./layer";

const close = (a: Point, b: Point, eps = 1e-6) => {
  expect(a.x).toBeCloseTo(b.x, -Math.log10(eps));
  expect(a.y).toBeCloseTo(b.y, -Math.log10(eps));
};

describe("homography", () => {
  const src = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];

  it("solves a plain scale and shift", () => {
    const dst = src.map((p) => ({ x: 2 * p.x + 10, y: 3 * p.y - 5 }));
    const h = solveHomography(src, dst)!;
    close(project(h, { x: 40, y: 20 }), { x: 90, y: 55 });
  });

  it("maps a perspective quad exactly and inverts", () => {
    const dst = [{ x: 120, y: 80 }, { x: 900, y: 110 }, { x: 860, y: 640 }, { x: 150, y: 600 }];
    const h = solveHomography(src, dst)!;
    src.forEach((p, i) => close(project(h, p), dst[i]));
    const inv = invertHomography(h)!;
    const p = { x: 37, y: 12 };
    close(project(inv, project(h, p)), p);
  });

  it("refuses three points in a line", () => {
    const line = [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }, { x: 0, y: 5 }];
    expect(solveHomography(line, src)).toBeNull();
  });
});

describe("angle folding", () => {
  it("folds half and quarter turns", () => {
    expect(foldHalfTurn(100)).toBe(-80);
    expect(foldHalfTurn(-90)).toBe(90);
    expect(foldQuarterTurn(89)).toBe(-1);
    expect(foldQuarterTurn(-46)).toBe(44);
  });
});

/** A rectangle of `r` turned by `deg` about its centre and moved, as dense edge points. */
function caseOutline(r: Rect, deg: number, dx: number, dy: number): Point[] {
  const cx = r.x + r.w / 2 + dx, cy = r.y + r.h / 2 + dy;
  const t = (deg * Math.PI) / 180;
  const pts: Point[] = [];
  for (let i = 0; i <= 20; i++) {
    const f = i / 20;
    for (const [u, v] of [[f, 0], [f, 1], [0, f], [1, f]]) {
      const x = (u - 0.5) * r.w, y = (v - 0.5) * r.h;
      pts.push({ x: cx + x * Math.cos(t) - y * Math.sin(t), y: cy + x * Math.sin(t) + y * Math.cos(t) });
    }
  }
  return pts;
}

function boxOf(pts: Point[]): Box {
  return [Math.min(...pts.map((p) => p.x)), Math.min(...pts.map((p) => p.y)), Math.max(...pts.map((p) => p.x)), Math.max(...pts.map((p) => p.y))];
}

describe("analyzeLayer", () => {
  const pattern = interlockedTen();
  const pallet = pattern.pallet;
  const layer = layerPattern(pattern, 1);
  // The "camera": pallet mm -> photo pixels, with some perspective (the far edge looks narrower).
  const cam: Homography = solveHomography(palletCorners(pallet), [
    { x: 300, y: 150 },
    { x: 1700, y: 180 },
    { x: 1800, y: 1300 },
    { x: 200, y: 1250 },
  ])!;
  const markersAt = (h: Homography, ids = [0, 1, 2, 3]): SeenMarker[] =>
    ids.map((id) => {
      const c = palletCorners(pallet)[id];
      return { id, corners: [[-25, -25], [25, -25], [25, 25], [-25, 25]].map(([x, y]) => project(h, { x: c.x + x, y: c.y + y })) };
    });

  function photoOfLayer(changes: Record<number, { deg?: number; dx?: number; dy?: number; gone?: boolean }>) {
    return layer.slots.flatMap((s, i) => {
      const ch = changes[i + 1] ?? {};
      if (ch.gone) return [];
      const pts = caseOutline(s, ch.deg ?? 0, ch.dx ?? 0, ch.dy ?? 0).map((p) => project(cam, p));
      return [{ box: boxOf(pts), outline: { points: pts, areaPx: 1 } }];
    });
  }
  const photo = { width: 2000, height: 1400 };

  it("passes a layer stacked to plan", () => {
    const out = analyzeLayer(photoOfLayer({}), markersAt(cam), layer, pallet, photo);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.layer.verdict).toBe("pass");
    expect(out.layer.slots.every((s) => s.present && Math.abs(s.rotationDeg) < 0.01 && Math.hypot(s.dxMm, s.dyMm) < 0.01)).toBe(true);
    expect(out.layer.extra).toEqual([]);
    // Planned slots are drawn back onto the photo where the cases are.
    close(out.layer.slots[0].plannedPx[0], project(cam, { x: layer.slots[0].x, y: layer.slots[0].y }), 1e-3);
  });

  it("finds a turned case, a shifted case and an empty slot", () => {
    const out = analyzeLayer(photoOfLayer({ 7: { deg: 9 }, 2: { dx: 20 }, 10: { gone: true } }), markersAt(cam), layer, pallet, photo);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const { slots, findings, verdict } = out.layer;
    expect(verdict).toBe("fail");
    expect(slots[6].rotationDeg).toBeCloseTo(9, 6);
    expect(slots[6].verdict).toBe("fail");
    expect(slots[1].dxMm).toBeCloseTo(20, 6);
    expect(slots[1].verdict).toBe("review");
    expect(slots[9].present).toBe(false);
    expect(findings.map((f) => `${f.code}:${f.slot}`).toSorted()).toEqual(["case_missing:10", "case_rotated:7", "case_shifted:2", "overhang:7"]);
    // Turned 9° on the edge row, its corner also sticks out past the pallet (about 13 mm).
    expect(findings.find((f) => f.code === "overhang")?.verdict).toBe("review");
    expect(findings.find((f) => f.slot === 7)?.area).toBeDefined();
  });

  it("knows a case turned the wrong way round (90°) even though its outline looks fine", () => {
    // Slot 1 is planned lengthwise; put a case there turned a quarter turn (its centre stays put).
    const out = analyzeLayer(photoOfLayer({ 1: { deg: 90 } }), markersAt(cam), layer, pallet, photo);
    expect(out.ok && Math.abs(out.layer.slots[0].rotationDeg)).toBeCloseTo(90, 6);
  });

  it("doesn't call a case turned because of creases in its tape", () => {
    // Every line on slot 1's case runs 10° off its sides.
    const hist = new Float32Array(HIST_BINS);
    for (const deg of [10, 100]) hist[Math.round((deg / 180) * HIST_BINS)] = 1;
    const tape: EdgeAngle = { deg: 10, strength: 0.6, hist };
    const cases = photoOfLayer({});
    const corners = caseOutline(layer.slots[0], 0, 0, 0).map((p) => project(cam, p));
    const [a, b, c, d] = [corners[0], corners[80], corners[81], corners[1]];
    const areaPx = Math.abs((c.x - a.x) * (d.y - b.y) - (d.x - b.x) * (c.y - a.y)) / 2;
    const rotation = (area: number) => {
      const taped = cases.map((k, i) => (i === 0 ? { ...k, outline: { ...k.outline, areaPx: area }, edge: tape } : k));
      const out = analyzeLayer(taped, markersAt(cam), layer, pallet, photo);
      return out.ok ? Math.abs(out.layer.slots[0].rotationDeg) : NaN;
    };
    expect(outlineFill({ points: cases[0].outline.points, areaPx })).toBeGreaterThan(MIN_FILL);
    expect(rotation(areaPx)).toBeLessThan(0.1);
    // A ragged outline can't overrule the lines.
    expect(rotation(areaPx * 0.7)).toBeGreaterThan(5);
  });

  it("says which markers are missing or out of order", () => {
    const cases = photoOfLayer({});
    const a = analyzeLayer(cases, markersAt(cam, [0, 1, 3]), layer, pallet, photo);
    expect(a.ok === false && a.reason).toMatch(/Corner marker 2 not in view/);
    const swapped = markersAt(cam).map((m) => ({ ...m, id: [0, 3, 2, 1][m.id] }));
    const b = analyzeLayer(cases, swapped, layer, pallet, photo);
    expect(b.ok === false && b.reason).toMatch(/aren't in order/);
  });
});

describe("relativeAngles", () => {
  const square = (cx: number, deg: number) => {
    const pts = caseOutline({ x: cx, y: 0, w: 100, h: 60 }, deg, 0, 0);
    return { points: pts, areaPx: 6000 };
  };

  it("flags the one case turned against the others, across the 90° wrap", () => {
    const r = relativeAngles([square(0, 1), square(200, 89.5), square(400, 0), square(600, 7), square(800, -0.5)].map((outline) => ({ outline })))!;
    expect(r.compared).toBe(5);
    expect(Math.abs(r.commonDeg)).toBeLessThan(0.6);
    expect(r.verdicts).toEqual(["pass", "pass", "pass", "review", "pass"]);
    expect(r.offDeg[3]).toBeCloseTo(7 - r.commonDeg, 6);
  });

  it("skips outlines that aren't rectangles and needs three to compare", () => {
    const hexagon = { points: [0, 60, 120, 180, 240, 300].map((d) => ({ x: Math.cos((d * Math.PI) / 180) * 50, y: Math.sin((d * Math.PI) / 180) * 50 })), areaPx: 6495 };
    const wrap = (os: { points: Point[]; areaPx: number }[]) => os.map((outline) => ({ outline }));
    expect(relativeAngles(wrap([square(0, 0), square(200, 0), hexagon]))).toBeNull();
    const r = relativeAngles(wrap([square(0, 0), square(200, 0), square(400, 0), hexagon]))!;
    expect(r.offDeg[3]).toBeNull();
    expect(r.compared).toBe(3);
  });

  /** Lines that all point one way, as strong as printed text: `deg` off the photo's axes. */
  const lines = (deg: number): EdgeAngle => ({ deg, strength: 0.6, hist: new Float32Array(0) });
  const faces = (crease: number | null): FaceSplit => ({ left: 0, right: 1000, crease, side: crease === null ? null : "right", front: [0, crease ?? 1000] });

  it("doesn't call a straight case turned because of creases in its tape", () => {
    const cases = [0, 200, 400, 600].map((x) => ({ outline: square(x, 0), edge: lines(0), frontEdge: lines(0), faces: faces(null) }));
    cases[3].frontEdge = lines(-9.7);
    expect(relativeAngles(cases)!.offDeg[3]).toBeCloseTo(0, 6);
  });

  it("still finds a case that really is turned, whatever its tape says", () => {
    const cases = [0, 200, 400, 600].map((x) => ({ outline: square(x, x === 600 ? 10 : 0), edge: lines(0), frontEdge: lines(0), faces: faces(null) }));
    const r = relativeAngles(cases)!;
    expect(r.offDeg[3]).toBeCloseTo(10, 6);
    expect(r.verdicts[3]).toBe("fail");
  });

  it("keeps the finer line angle when it agrees with the outline, or the outline is ragged, or two faces show", () => {
    const off = (outline: { points: Point[]; areaPx: number }, deg: number, crease: number | null = null) => {
      const straight = [0, 200, 400].map((x) => ({ outline: square(x, 0), edge: lines(0), frontEdge: lines(0), faces: faces(null) }));
      return relativeAngles([...straight, { outline, edge: lines(deg), frontEdge: lines(deg), faces: faces(crease) }])!.offDeg[3];
    };
    expect(off(square(600, 0), 1.5)).toBeCloseTo(1.5, 6);
    expect(off({ ...square(600, 0), areaPx: 4800 }, -9)).toBeCloseTo(-9, 6);
    expect(off(square(600, 0), -9, 650)).toBeCloseTo(-9, 6);
  });

  it("isn't thrown by the dark gap beside a case being taken for a narrow side face", () => {
    const cases = [0, 200, 400, 600].map((x) => ({ outline: square(x, 0), edge: lines(0), frontEdge: lines(0), faces: faces(null) }));
    cases[3] = { ...cases[3], frontEdge: lines(-13.2), faces: { left: 600, right: 700, crease: 696, side: "right", front: [600, 696] } };
    expect(relativeAngles(cases)!.offDeg[3]).toBeCloseTo(0, 6);
  });

  it("leaves out detections the model isn't confident are cases", () => {
    const cases = [square(0, 0), square(200, 0.5), square(400, 0), square(600, 12)].map((outline, i) => ({ outline, score: i === 3 ? 0.45 : 0.9 }));
    const r = relativeAngles(cases)!;
    expect(r.compared).toBe(3);
    expect(r.offDeg[3]).toBeNull();
    expect(r.verdicts).toEqual(["pass", "pass", "pass", null]);
  });
});

describe("edgeDegOnPallet", () => {
  it("undoes perspective that bends a case's angles in the photo", () => {
    // A 200 x 140 mm case turned 5° with print lines, seen by a strongly tilted camera.
    const mmToPx = solveHomography(
      [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }, { x: 0, y: 400 }],
      [{ x: 40, y: 10 }, { x: 260, y: 40 }, { x: 290, y: 290 }, { x: 0, y: 250 }],
    )!;
    const pxToMm = invertHomography(mmToPx)!;
    const t = (5 * Math.PI) / 180;
    const shade = (p: Point) => {
      const u = (p.x - 200) * Math.cos(t) + (p.y - 200) * Math.sin(t);
      const v = -(p.x - 200) * Math.sin(t) + (p.y - 200) * Math.cos(t);
      if (Math.abs(u) > 100 || Math.abs(v) > 70) return 40;
      const line = (Math.abs(v) < 50 && ((Math.floor(v) % 10) + 10) % 10 < 2) || (Math.abs(u) < 80 && ((Math.floor(u) % 14) + 14) % 14 < 2);
      return line ? 90 : 200;
    };
    const size = 300;
    const gray = new Float32Array(size * size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        let sum = 0;
        for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) sum += shade(project(pxToMm, { x: x + (i + 0.5) / 3, y: y + (j + 0.5) / 3 }));
        gray[y * size + x] = sum / 9;
      }
    const edge = edgeAngle(gray, size, size, { on: new Uint8Array(size * size).fill(1), x0: 0, y0: 0, w: size, h: size })!;
    const centre = project(mmToPx, { x: 200, y: 200 });
    expect(edgeDegOnPallet(edge, centre, pxToMm)).toBeCloseTo(5, 0);
    // Read in the photo itself, the same edges come out more than a degree off.
    expect(Math.abs(edge.deg - 5)).toBeGreaterThan(1);
  });
});
