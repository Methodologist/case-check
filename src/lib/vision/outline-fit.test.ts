import { describe, expect, it } from "vitest";
import type { Point } from "../scale";
import { minAreaRect, rectAtAngle } from "./measure";
import { fitOutline, insetPolygon } from "./outline-fit";

/** Edge points every pixel along the polygon's sides (as outlineOf gives them, densely). */
function edgePoints(corners: readonly Point[]): Point[] {
  const out: Point[] = [];
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length];
    const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y));
    for (let k = 0; k < n; k++) out.push({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n });
  });
  return out;
}

/** Each expected corner has a fitted corner within `tol`. */
function expectCorners(got: readonly Point[], want: readonly Point[], tol: number) {
  expect(got).toHaveLength(4);
  for (const w of want) expect(Math.min(...got.map((g) => Math.hypot(g.x - w.x, g.y - w.y)))).toBeLessThan(tol);
}

describe("fitOutline", () => {
  it("gives a clean rectangle's own corners", () => {
    const sq = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }];
    const pts = edgePoints(sq);
    expectCorners(fitOutline(pts, minAreaRect(pts)!), sq, 1.5);
  });

  it("follows a turned rectangle", () => {
    const t = (10 * Math.PI) / 180;
    const at = (u: number, v: number) => ({ x: 400 + u * Math.cos(t) - v * Math.sin(t), y: 300 + u * Math.sin(t) + v * Math.cos(t) });
    const quad = [at(-150, -100), at(150, -100), at(150, 100), at(-150, 100)];
    const pts = edgePoints(quad);
    expectCorners(fitOutline(pts, minAreaRect(pts)!), quad, 1.5);
  });

  it("follows a trapezoid (a case seen a little from one side) where the rectangle can't", () => {
    const trap = [{ x: 100, y: 100 }, { x: 300, y: 110 }, { x: 300, y: 240 }, { x: 100, y: 250 }];
    const pts = edgePoints(trap);
    const rect = rectAtAngle(pts, 0)!;
    expectCorners(fitOutline(pts, rect), trap, 2);
    // The rectangle stands 10 px off at the right end, top and bottom.
    expect(rect.corners.some((c) => Math.abs(c.y - 100) < 0.5 && c.x > 299)).toBe(true);
  });

  it("isn't pulled out by a flap sticking up from one side", () => {
    const sq = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }];
    // A 30 px wide flap 20 px tall on the top edge.
    const pts = [...edgePoints(sq), ...edgePoints([{ x: 180, y: 80 }, { x: 210, y: 80 }, { x: 210, y: 100 }, { x: 180, y: 100 }])];
    const rect = rectAtAngle(pts, 0)!;
    expect(Math.min(...rect.corners.map((c) => c.y))).toBe(80);
    expectCorners(fitOutline(pts, rect), sq, 2);
  });

  it("keeps the rectangle's side where that side's edge points are missing (cut to the front face)", () => {
    const sq = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 250 }, { x: 100, y: 250 }];
    // No left side: only points at x >= 101 survive, as when a case is cut to its front face.
    const pts = edgePoints(sq).filter((p) => p.x >= 101 || p.y === 100 || p.y === 250);
    const got = fitOutline(pts, rectAtAngle(pts, 0)!);
    expectCorners(got, sq, 2);
  });

  it("keeps the rectangle when the points don't make a side", () => {
    const pts = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
    const rect = rectAtAngle(pts, 0)!;
    expect(fitOutline(pts, rect)).toEqual(rect.corners);
  });
});

describe("insetPolygon", () => {
  it("moves every side inward by the distance, either way round", () => {
    const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const want = [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }];
    for (const poly of [sq, sq.toReversed()]) {
      const got = insetPolygon(poly, 1);
      for (const w of want) expect(got.some((g) => Math.hypot(g.x - w.x, g.y - w.y) < 1e-9)).toBe(true);
    }
  });
});
