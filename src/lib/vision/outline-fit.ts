/**
 * Drawing a case's outline tight to its shading. A case's rectangle (caseRect in layer.ts) is one
 * angle stretched to the furthest edge point on every side, so perspective (a case photographed a
 * little from one side is a slight trapezoid) and any bump in the mask leave it loose along most
 * of a side. Here each side gets its own straight line through the shading's edge instead. The
 * shape is for drawing; the checks use only its direction (outlineDeg), to catch a wrong line angle.
 */
import type { Point } from "../scale";
import { minAreaRect, type RotatedRect } from "./measure";

/** Share of each side's length left out at both ends, where mask corners round off. */
const END_SKIP = 0.12;
/** Edge samples along each side. */
const BINS = 32;
/** Share of the samples furthest from the first line dropped before fitting again (bumps, flaps). */
const TRIM = 0.25;
/**
 * Edge points further in than this share of the case's depth from the rectangle's side belong to
 * something else (the far side, a hole); a side without enough near points keeps the rectangle's.
 */
const SIDE_BAND = 0.15;
/** A side steeper than this against the rectangle is a bad fit: the rectangle's side is kept. */
const MAX_TILT = Math.tan((12 * Math.PI) / 180);
/** A corner further than this share of the shorter side from the rectangle's corner: keep the rectangle. */
const MAX_CORNER_MOVE = 0.15;

/** A line `across = a + b * along` in the rectangle's own axes. */
interface Line {
  a: number;
  b: number;
}

function fitLine(xs: number[], ys: number[]): Line | null {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (sxx === 0) return null;
  const b = sxy / sxx;
  return { a: my - b * mx, b };
}

/** Least squares, then again without the samples furthest from the first line. */
function robustLine(xs: number[], ys: number[]): Line | null {
  const first = fitLine(xs, ys);
  if (!first) return null;
  const keep = xs
    .map((x, i) => ({ x, y: ys[i], r: Math.abs(ys[i] - (first.a + first.b * x)) }))
    .toSorted((p, q) => p.r - q.r)
    .slice(0, Math.max(2, Math.round(xs.length * (1 - TRIM))));
  return fitLine(keep.map((p) => p.x), keep.map((p) => p.y));
}

/**
 * The side's edge: along the side, in bins, the outermost edge point (`outer` -1 for the low side,
 * +1 for the high side), then a line through them. Only points within `band` of the rectangle's
 * side at `at` count.
 */
function sideLine(uv: readonly { s: number; t: number }[], lo: number, hi: number, at: number, band: number, outer: 1 | -1): Line | null {
  const from = lo + (hi - lo) * END_SKIP;
  const span = (hi - lo) * (1 - 2 * END_SKIP);
  const best: (number | null)[] = Array(BINS).fill(null);
  for (const { s, t } of uv) {
    const k = Math.floor(((s - from) / span) * BINS);
    if (k < 0 || k >= BINS || Math.abs(t - at) > band) continue;
    const cur = best[k];
    if (cur === null || t * outer > cur * outer) best[k] = t;
  }
  const xs: number[] = [], ys: number[] = [];
  best.forEach((t, k) => {
    if (t === null) return;
    xs.push(from + ((k + 0.5) / BINS) * span);
    ys.push(t);
  });
  if (xs.length < BINS / 3) return null;
  const line = robustLine(xs, ys);
  return line && Math.abs(line.b) <= MAX_TILT ? line : null;
}

/**
 * Four corners hugging the outline's edge points, each side its own line, in order round the
 * case. A side that won't fit (too few points, too steep) keeps the rectangle's side; a
 * result that strays far from the rectangle gives the rectangle's corners back.
 */
export function fitOutline(points: readonly Point[], rect: RotatedRect): Point[] {
  const t = (rect.angleDeg * Math.PI) / 180;
  const ux = Math.cos(t), uy = Math.sin(t);
  const uv = points.map((p) => ({ u: p.x * ux + p.y * uy, v: -p.x * uy + p.y * ux }));
  // The rectangle's extent along its own axes (its corner order can start anywhere).
  const us = rect.corners.map((p) => p.x * ux + p.y * uy);
  const vs = rect.corners.map((p) => -p.x * uy + p.y * ux);
  const minU = Math.min(...us), maxU = Math.max(...us), minV = Math.min(...vs), maxV = Math.max(...vs);

  const alongU = uv.map(({ u, v }) => ({ s: u, t: v }));
  const alongV = uv.map(({ u, v }) => ({ s: v, t: u }));
  const bandV = (maxV - minV) * SIDE_BAND, bandU = (maxU - minU) * SIDE_BAND;
  const top = sideLine(alongU, minU, maxU, minV, bandV, -1) ?? { a: minV, b: 0 };
  const bottom = sideLine(alongU, minU, maxU, maxV, bandV, 1) ?? { a: maxV, b: 0 };
  const left = sideLine(alongV, minV, maxV, minU, bandU, -1) ?? { a: minU, b: 0 };
  const right = sideLine(alongV, minV, maxV, maxU, bandU, 1) ?? { a: maxU, b: 0 };

  const toPhoto = (u: number, v: number): Point => ({ x: u * ux - v * uy, y: u * uy + v * ux });
  // Where `v = h.a + h.b u` meets `u = w.a + w.b v`.
  const meet = (h: Line, w: Line): Point | null => {
    const det = 1 - h.b * w.b;
    if (Math.abs(det) < 1e-9) return null;
    const u = (w.a + w.b * h.a) / det;
    return toPhoto(u, h.a + h.b * u);
  };
  const corners = [meet(top, left), meet(top, right), meet(bottom, right), meet(bottom, left)];
  const square = [toPhoto(minU, minV), toPhoto(maxU, minV), toPhoto(maxU, maxV), toPhoto(minU, maxV)];
  const limit = Math.min(maxU - minU, maxV - minV) * MAX_CORNER_MOVE;
  const ok = corners.every((c, i) => c && Math.hypot(c.x - square[i].x, c.y - square[i].y) <= limit);
  return ok ? (corners as Point[]) : rect.corners;
}

/**
 * The direction of the outline's four sides in degrees (mod 90°), longer sides counting for more.
 * Only worth trusting when the outline is a clean rectangle (see MIN_FILL).
 */
export function outlineDeg(points: readonly Point[]): number | null {
  const rect = minAreaRect(points);
  if (!rect) return null;
  const q = fitOutline(points, rect);
  // Averaged at four times the angle, so sides a quarter turn apart count as the same direction.
  let c = 0, s = 0;
  q.forEach((p, i) => {
    const n = q[(i + 1) % q.length];
    const len = Math.hypot(n.x - p.x, n.y - p.y), a = 4 * Math.atan2(n.y - p.y, n.x - p.x);
    c += len * Math.cos(a);
    s += len * Math.sin(a);
  });
  return (Math.atan2(s, c) * 45) / Math.PI;
}

/**
 * The convex polygon moved inward by `by` on every side, so a line of width 2 * `by` drawn on it
 * stays inside the original edge.
 */
export function insetPolygon(pts: readonly Point[], by: number): Point[] {
  const n = pts.length;
  if (n < 3 || by === 0) return [...pts];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[i], q = pts[(i + 1) % n];
    area += p.x * q.y - q.x * p.y;
  }
  const turn = area > 0 ? 1 : -1;
  // Each side moved inward along its normal.
  const sides = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const dx = (q.x - p.x) / len, dy = (q.y - p.y) / len;
    const nx = -dy * turn, ny = dx * turn;
    return { p: { x: p.x + nx * by, y: p.y + ny * by }, dx, dy };
  });
  return sides.map((s, i) => {
    const r = sides[(i + n - 1) % n];
    const det = r.dx * s.dy - r.dy * s.dx;
    if (Math.abs(det) < 1e-9) return s.p;
    const k = ((s.p.x - r.p.x) * s.dy - (s.p.y - r.p.y) * s.dx) / det;
    return { x: r.p.x + k * r.dx, y: r.p.y + k * r.dy };
  });
}
