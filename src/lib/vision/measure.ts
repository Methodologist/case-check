/**
 * Measuring a case from its outline and the printed marker lying on it.
 *
 * The outline comes from the model's mask, read at full model-input resolution (maskOutline in
 * carton-seg.ts). We find the smallest rotated rectangle around its edge points (so a case lying at
 * an angle in the picture still measures right) and convert pixels to millimetres with the marker.
 * Only valid when the marker lies flat on the surface being measured and the photo is taken roughly
 * straight on (marker skew close to 1).
 */
import { markerSkew, mmPerPixel, type Point } from "../scale";
import type { Box, Letterbox } from "./carton-seg";

export interface RotatedRect {
  center: Point;
  /** Side lengths along `angleDeg` and across it. */
  width: number;
  height: number;
  angleDeg: number;
  corners: Point[];
}

const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Convex hull, counter-clockwise (Andrew's monotone chain). */
export function convexHull(points: readonly Point[]): Point[] {
  const pts = points.toSorted((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (const p of pts.toReversed()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Smallest-area rectangle around the points, at any rotation. Null for fewer than 3 distinct points. */
export function minAreaRect(points: readonly Point[]): RotatedRect | null {
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  let best: { area: number; angle: number; minU: number; maxU: number; minV: number; maxV: number } | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const ux = Math.cos(angle), uy = Math.sin(angle);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.y * uy;
      const v = -p.x * uy + p.y * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, angle, minU, maxU, minV, maxV };
  }
  const { angle, minU, maxU, minV, maxV } = best!;
  const ux = Math.cos(angle), uy = Math.sin(angle);
  const at = (u: number, v: number): Point => ({ x: u * ux - v * uy, y: u * uy + v * ux });
  const corners = [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)];
  let deg = (angle * 180) / Math.PI;
  while (deg <= -90) deg += 180;
  while (deg > 90) deg -= 180;
  return { center: at((minU + maxU) / 2, (minV + maxV) / 2), width: maxU - minU, height: maxV - minV, angleDeg: deg, corners };
}

/** The rectangle around the points with its sides at `deg` and `deg + 90`. */
export function rectAtAngle(points: readonly Point[], deg: number): RotatedRect | null {
  if (points.length < 3) return null;
  const t = (deg * Math.PI) / 180;
  const ux = Math.cos(t), uy = Math.sin(t);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const p of points) {
    const u = p.x * ux + p.y * uy;
    const v = -p.x * uy + p.y * ux;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u);
    minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  }
  if (maxU - minU === 0 || maxV - minV === 0) return null;
  const at = (u: number, v: number): Point => ({ x: u * ux - v * uy, y: u * uy + v * ux });
  return {
    center: at((minU + maxU) / 2, (minV + maxV) / 2),
    width: maxU - minU,
    height: maxV - minV,
    angleDeg: deg,
    corners: [at(minU, minV), at(maxU, minV), at(maxU, maxV), at(minU, maxV)],
  };
}

/** Size of one model-input pixel in photo pixels: the finest step the outline can resolve. */
export function inputPixelPx(lb: Letterbox): number {
  return 1 / lb.scale;
}

export const centroid = (pts: readonly Point[]): Point => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
});

/** Index of the case whose box holds the point (the smallest such box), or -1. */
export function caseAt(boxes: readonly Box[], p: Point): number {
  let best = -1, bestArea = Infinity;
  boxes.forEach((b, i) => {
    const area = (b[2] - b[0]) * (b[3] - b[1]);
    if (p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3] && area < bestArea) {
      best = i;
      bestArea = area;
    }
  });
  return best;
}

export interface CaseMeasurement {
  lengthMm: number;
  widthMm: number;
  mmPerPx: number;
  /** Marker skew: 1 = seen straight on. */
  skew: number;
  /** The measured rectangle, in photo pixels. */
  rect: RotatedRect;
  /** The outline's resolution (one model-input pixel) in mm: the finest step it can measure. */
  resolutionMm: number;
  /**
   * How much of the rectangle the outline fills (0..1). A case top seen straight down fills nearly
   * all of it; a box seen from the side (two faces, a six-sided outline) or partly hidden fills less.
   */
  fill: number;
}

/** Below this fill the outline isn't the flat top of one case, so its size is not reported. */
export const MIN_FILL = 0.9;

/** Whether a box touches the photo's edge (within `margin` pixels): the case may be cut off. */
export function touchesEdge(box: Box, width: number, height: number, margin: number): boolean {
  return box[0] <= margin || box[1] <= margin || box[2] >= width - margin || box[3] >= height - margin;
}

/** How much of its smallest rectangle an outline fills (0..1); see CaseMeasurement.fill. */
export function outlineFill(outline: { points: readonly Point[]; areaPx: number }): number {
  const rect = minAreaRect(outline.points);
  return rect && rect.width > 0 && rect.height > 0 ? Math.min(1, outline.areaPx / (rect.width * rect.height)) : 0;
}

/**
 * Length and width of the case top in millimetres, from its outline (edge points and enclosed
 * area, in photo pixels: see maskOutline) and the marker lying on it.
 */
export function measureCase(
  outline: { points: readonly Point[]; areaPx: number },
  lb: Letterbox,
  markerCorners: readonly Point[],
  markerSideMm: number,
): CaseMeasurement | null {
  const rect = minAreaRect(outline.points);
  if (!rect || rect.width === 0 || rect.height === 0) return null;
  const mmPerPx = mmPerPixel(markerCorners, markerSideMm);
  const a = rect.width * mmPerPx;
  const b = rect.height * mmPerPx;
  return {
    fill: Math.min(1, outline.areaPx / (rect.width * rect.height)),
    lengthMm: Math.max(a, b),
    widthMm: Math.min(a, b),
    mmPerPx,
    skew: markerSkew(markerCorners),
    rect,
    resolutionMm: inputPixelPx(lb) * mmPerPx,
  };
}
