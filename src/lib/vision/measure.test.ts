import { describe, expect, it } from "vitest";
import { letterbox } from "./carton-seg";
import { caseAt, convexHull, measureCase, MIN_FILL, minAreaRect, touchesEdge } from "./measure";

describe("touchesEdge", () => {
  it("flags boxes at or within the margin of the photo edge", () => {
    expect(touchesEdge([0, 100, 200, 300], 1000, 800, 4)).toBe(true);
    expect(touchesEdge([100, 100, 998, 300], 1000, 800, 4)).toBe(true);
    expect(touchesEdge([10, 10, 990, 790], 1000, 800, 4)).toBe(false);
  });
});

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
];

describe("convexHull", () => {
  it("drops points inside the outline", () => {
    const hull = convexHull([...square(0, 0, 10), { x: 5, y: 5 }, { x: 2, y: 7 }]);
    expect(hull).toHaveLength(4);
  });
});

describe("minAreaRect", () => {
  it("fits an upright rectangle exactly", () => {
    const r = minAreaRect([{ x: 10, y: 20 }, { x: 210, y: 20 }, { x: 210, y: 120 }, { x: 10, y: 120 }, { x: 50, y: 60 }])!;
    expect([Math.max(r.width, r.height), Math.min(r.width, r.height)]).toEqual([200, 100]);
    expect(r.center).toEqual({ x: 110, y: 70 });
  });

  it("finds a rotated rectangle's true size, not its upright bounding box", () => {
    const a = (30 * Math.PI) / 180;
    const pts = [
      [0, 0],
      [200, 0],
      [200, 100],
      [0, 100],
    ].map(([u, v]) => ({ x: 500 + u * Math.cos(a) - v * Math.sin(a), y: 300 + u * Math.sin(a) + v * Math.cos(a) }));
    const r = minAreaRect(pts)!;
    expect(Math.max(r.width, r.height)).toBeCloseTo(200, 6);
    expect(Math.min(r.width, r.height)).toBeCloseTo(100, 6);
    expect([30, -60]).toContainEqual(Math.round(r.angleDeg));
  });

  it("needs at least three distinct points", () => {
    expect(minAreaRect([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeNull();
  });
});

describe("caseAt", () => {
  it("picks the smallest box holding the point", () => {
    expect(caseAt([[0, 0, 100, 100], [10, 10, 50, 50], [200, 200, 300, 300]], { x: 20, y: 20 })).toBe(1);
    expect(caseAt([[0, 0, 10, 10]], { x: 50, y: 50 })).toBe(-1);
  });
});

describe("measureCase", () => {
  const lb = letterbox(1280, 960); // scale 0.5: one model-input pixel is 2 photo pixels

  it("measures a case top from its outline and a marker on it", () => {
    // A 320 x 160 px case top, turned 20 degrees, with points along its edges.
    const a = (20 * Math.PI) / 180;
    const points = [];
    for (let t = 0; t <= 1; t += 0.05) {
      for (const [u, v] of [[t * 320, 0], [320, t * 160], [t * 320, 160], [0, t * 160]]) {
        points.push({ x: 600 + u * Math.cos(a) - v * Math.sin(a), y: 300 + u * Math.sin(a) + v * Math.cos(a) });
      }
    }
    // A 50 mm marker seen as 100 px: 0.5 mm per pixel, so the case is 160 x 80 mm.
    const m = measureCase({ points, areaPx: 320 * 160 }, lb, square(650, 350, 100), 50)!;
    expect(m.lengthMm).toBeCloseTo(160, 6);
    expect(m.widthMm).toBeCloseTo(80, 6);
    expect(m.mmPerPx).toBe(0.5);
    expect(m.skew).toBe(1);
    expect(m.resolutionMm).toBe(1); // 2 photo px x 0.5 mm
    expect(m.fill).toBeCloseTo(1, 6);
  });

  it("reports a low fill for an outline that isn't one flat rectangle", () => {
    // A box seen from the side: front face plus a slanted top face, a six-sided outline.
    const hexagon = [
      { x: 0, y: 120 }, { x: 120, y: 0 }, { x: 320, y: 0 }, { x: 320, y: 140 }, { x: 200, y: 260 }, { x: 0, y: 260 },
    ];
    const shoelace = Math.abs(hexagon.reduce((s, p, i) => {
      const q = hexagon[(i + 1) % hexagon.length];
      return s + p.x * q.y - q.x * p.y;
    }, 0)) / 2;
    const m = measureCase({ points: hexagon, areaPx: shoelace }, lb, square(100, 100, 100), 50)!;
    expect(m.fill).toBeLessThan(MIN_FILL);
  });

  it("gives nothing for an empty outline", () => {
    expect(measureCase({ points: [], areaPx: 0 }, lb, square(0, 0, 10), 50)).toBeNull();
  });
});
