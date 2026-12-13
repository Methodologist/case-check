/**
 * Pallet patterns: where each case should sit in a layer, in millimetres, seen from above.
 *
 * The origin is the pallet's top-left corner as the overhead camera sees it, x to the right along
 * the pallet's length and y down along its width. A layer check compares where cases really are
 * with these planned rectangles.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PalletSize {
  lengthMm: number;
  widthMm: number;
}

/** A 48 x 40 inch pallet, the common size in North America. */
export const PALLET_48X40: PalletSize = { lengthMm: 1219, widthMm: 1016 };

export interface LayerPattern {
  id: string;
  name: string;
  /** Planned case rectangles; slot numbers are index + 1, in placement order. */
  slots: Rect[];
}

export interface PalletPattern {
  id: string;
  name: string;
  pallet: PalletSize;
  /** Layers alternate through this list: layer 1 uses [0], layer 2 uses [1], and so on. */
  layers: LayerPattern[];
}

function row(y: number, count: number, w: number, h: number, x0: number): Rect[] {
  return Array.from({ length: count }, (_, i) => ({ x: x0 + i * w, y, w, h }));
}

/**
 * Ten 400 x 300 mm cases per layer: two rows of three lengthwise and one row of four turned
 * sideways. Layer B puts the turned row at the other end, so the seams of one layer are covered
 * by the cases above it (an interlocked, or "bricked", pattern).
 */
export function interlockedTen(pallet: PalletSize = PALLET_48X40): PalletPattern {
  const caseL = 400;
  const caseW = 300;
  const blockL = caseL * 3; // 1200
  const blockW = caseW * 2 + caseL; // 1000
  const x0 = (pallet.lengthMm - blockL) / 2;
  const y0 = (pallet.widthMm - blockW) / 2;

  const a: Rect[] = [
    ...row(y0, 3, caseL, caseW, x0),
    ...row(y0 + caseW, 3, caseL, caseW, x0),
    ...row(y0 + 2 * caseW, 4, caseW, caseL, x0),
  ];
  const b: Rect[] = [
    ...row(y0, 4, caseW, caseL, x0),
    ...row(y0 + caseL, 3, caseL, caseW, x0),
    ...row(y0 + caseL + caseW, 3, caseL, caseW, x0),
  ];

  return {
    id: "interlocked-10",
    name: "Interlocked, 10 per layer",
    pallet,
    layers: [
      { id: "A", name: "Layer A", slots: a },
      { id: "B", name: "Layer B", slots: b },
    ],
  };
}

export const PATTERNS: Record<string, PalletPattern> = {
  "interlocked-10": interlockedTen(),
};

export function layerPattern(pattern: PalletPattern, layer: number): LayerPattern {
  if (!Number.isInteger(layer) || layer < 1) {
    throw new Error(`Layers are numbered from 1, got ${layer}`);
  }
  return pattern.layers[(layer - 1) % pattern.layers.length];
}

/**
 * The rectangle a case really covers when it is moved by (dx, dy) and turned by `rotationDeg`
 * about its centre: the axis-aligned box around the turned rectangle. Used for overhang.
 */
export function placedBounds(planned: Rect, dxMm: number, dyMm: number, rotationDeg: number): Rect {
  const t = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  const w = planned.w * c + planned.h * s;
  const h = planned.w * s + planned.h * c;
  const cx = planned.x + planned.w / 2 + dxMm;
  const cy = planned.y + planned.h / 2 + dyMm;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** How far a rectangle sticks out past the pallet edge (0 if it doesn't). */
export function overhangMm(r: Rect, pallet: PalletSize): number {
  return Math.max(0, -r.x, -r.y, r.x + r.w - pallet.lengthMm, r.y + r.h - pallet.widthMm);
}
