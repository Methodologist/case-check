/**
 * Turning pixels into millimetres with one printed square marker (an ArUco marker).
 *
 * The camera sees the marker as four corner points. Because we know how big the printed
 * square really is, the average length of its sides in pixels gives a millimetres-per-pixel
 * scale. That scale is only right for things lying flat in the same plane as the marker, seen
 * roughly straight on, so `markerSkew` reports how tilted the view is.
 */

export type Point = { x: number; y: number };

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function sideLengths(corners: readonly Point[]): number[] {
  if (corners.length !== 4) {
    throw new Error(`A square marker has 4 corners, got ${corners.length}`);
  }
  return corners.map((c, i) => distance(c, corners[(i + 1) % 4]));
}

/** Millimetres per pixel, from the marker's four corners (in order around the square). */
export function mmPerPixel(corners: readonly Point[], markerSideMm: number): number {
  if (!(markerSideMm > 0)) {
    throw new Error(`Marker size must be a positive number of millimetres, got ${markerSideMm}`);
  }
  const sides = sideLengths(corners);
  const meanPx = sides.reduce((sum, s) => sum + s, 0) / sides.length;
  if (meanPx === 0) {
    throw new Error("The marker's corners are all at the same point");
  }
  return markerSideMm / meanPx;
}

/**
 * How out-of-square the marker looks: longest side divided by shortest side.
 * 1.0 means seen straight on. Above about 1.1 the camera is tilted enough that
 * measurements drift by several percent, so the app should ask for a straighter view.
 */
export function markerSkew(corners: readonly Point[]): number {
  const sides = sideLengths(corners);
  const shortest = Math.min(...sides);
  if (shortest === 0) {
    return Infinity;
  }
  return Math.max(...sides) / shortest;
}

/** The real distance between two points in the marker's plane, in millimetres. */
export function measureMm(a: Point, b: Point, scaleMmPerPixel: number): number {
  return distance(a, b) * scaleMmPerPixel;
}
