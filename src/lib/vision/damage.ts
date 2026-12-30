/**
 * The damage check's geometry: which part of the photo each case's crop covers, how it is fitted
 * into the model's square input, and how the model's coarse heatmap maps back onto the photo.
 *
 * The fit matches training/prepare_damage.py (clipped to the photo, then letterboxed with grey 114).
 * The margin round the case is smaller than training's 8%: see DAMAGE_MARGIN.
 */
import type { Box, Pt } from "./carton-seg";

/** The damage model's input size (pixels square). */
export const DAMAGE_INPUT = 224;
/**
 * Margin added round each case's box before cropping, as a fraction of its width and height. At
 * training's 8% the crop takes in the floor, the dark gap and the next case, and on our own photos the
 * model took those for damage: 22 of 334 intact cases flagged, against 7 to 10 at 2 to 4%, with the
 * public test set's damage caught as often (23 to 24 of 406 missed, 23 before). At 0 it gets worse again.
 */
export const DAMAGE_MARGIN = 0.03;
/**
 * Other framings a case about to be rejected is scored at: tighter, looser, and nudged 3% of its
 * size each way. On one of our own photos the model's score swung from 0.15 to 0.99 with a 10 px
 * move of the crop, so a reject must hold at every one. dx, dy: fractions of the box's size.
 */
export const STEADY_VIEWS: readonly { margin: number; dx: number; dy: number }[] = [
  { margin: 0, dx: 0, dy: 0 },
  { margin: 0.06, dx: 0, dy: 0 },
  { margin: DAMAGE_MARGIN, dx: -0.03, dy: 0 },
  { margin: DAMAGE_MARGIN, dx: 0.03, dy: 0 },
  { margin: DAMAGE_MARGIN, dx: 0, dy: -0.03 },
  { margin: DAMAGE_MARGIN, dx: 0, dy: 0.03 },
];
/**
 * Cases whose crop is narrower than this (photo pixels) aren't checked: upscaled that far, the
 * model is guessing at blur. Distant cases in a whole-pallet photo can fall under it.
 */
export const MIN_DAMAGE_PX = 64;

/** A crop of the photo, in whole photo pixels. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the crop sits inside the model's square input. */
export interface CropFit {
  scale: number;
  padX: number;
  padY: number;
}

/** The model's verdict on one case. */
export interface CartonDamage {
  /** 0 (looks intact) to 1 (looks damaged), with the case framed at DAMAGE_MARGIN. */
  score: number;
  /**
   * The lowest score over that and the STEADY_VIEWS framings: a reject needs every one over the
   * line. Only cases scoring over the reject line get the extra framings; for the rest it is score.
   */
  lowest: number;
  /** Heatmap, camSize x camSize, row by row: per-area evidence (logits; above 0 leans damaged). */
  cam: Float32Array;
  camSize: number;
  crop: CropRect;
  fit: CropFit;
}

/** The case's box plus the margin, clipped to the photo (as prepare_damage.crop_box). */
export function damageCrop(box: Box, width: number, height: number, margin = DAMAGE_MARGIN): CropRect {
  const [x0, y0, x1, y1] = box;
  const mx = (x1 - x0) * margin;
  const my = (y1 - y0) * margin;
  const xa = Math.max(0, Math.floor(x0 - mx));
  const ya = Math.max(0, Math.floor(y0 - my));
  const xb = Math.min(width, Math.round(x1 + mx));
  const yb = Math.min(height, Math.round(y1 + my));
  return { x: xa, y: ya, w: Math.max(0, xb - xa), h: Math.max(0, yb - ya) };
}

/** The case's crop at each of the STEADY_VIEWS framings. */
export function steadyCrops(box: Box, width: number, height: number): CropRect[] {
  const bw = box[2] - box[0];
  const bh = box[3] - box[1];
  return STEADY_VIEWS.map(({ margin, dx, dy }) =>
    damageCrop([box[0] + dx * bw, box[1] + dy * bh, box[2] + dx * bw, box[3] + dy * bh], width, height, margin),
  );
}

/** Whether a crop is big enough in the photo to judge. */
export function bigEnough(crop: CropRect): boolean {
  return Math.min(crop.w, crop.h) >= MIN_DAMAGE_PX;
}

/** The crop scaled to fit the square input, centred, the rest grey. */
export function fitCrop(crop: CropRect, size = DAMAGE_INPUT): CropFit & { width: number; height: number } {
  const scale = size / Math.max(crop.w, crop.h);
  const width = Math.max(1, Math.round(crop.w * scale));
  const height = Math.max(1, Math.round(crop.h * scale));
  return { scale, padX: Math.floor((size - width) / 2), padY: Math.floor((size - height) / 2), width, height };
}

export const sigmoid = (v: number) => 1 / (1 + Math.exp(-v));

export const logit = (p: number) => Math.log(p / (1 - p));

/**
 * The heatmap's raw evidence at a point of the photo, sampled smoothly between its cells; null
 * outside the crop. Above 0 leans damaged.
 */
export function camAt(d: CartonDamage, p: Pt, size = DAMAGE_INPUT): number | null {
  const u = (p.x - d.crop.x) * d.fit.scale + d.fit.padX;
  const v = (p.y - d.crop.y) * d.fit.scale + d.fit.padY;
  if (u < 0 || v < 0 || u > size || v > size) return null;
  const n = d.camSize;
  // Cell centres sit at (i + 0.5) * size / n.
  const cx = Math.min(n - 1, Math.max(0, (u / size) * n - 0.5));
  const cy = Math.min(n - 1, Math.max(0, (v / size) * n - 0.5));
  const i0 = Math.floor(cx), j0 = Math.floor(cy);
  const i1 = Math.min(n - 1, i0 + 1), j1 = Math.min(n - 1, j0 + 1);
  const fx = cx - i0, fy = cy - j0;
  const at = (i: number, j: number) => d.cam[j * n + i];
  const top = at(i0, j0) * (1 - fx) + at(i1, j0) * fx;
  const bottom = at(i0, j1) * (1 - fx) + at(i1, j1) * fx;
  return top * (1 - fy) + bottom * fy;
}

/** How damaged the model thinks the case looks at a point of the photo, 0 to 1 (0 outside the crop). */
export function damageAt(d: CartonDamage, p: Pt, size = DAMAGE_INPUT): number {
  const v = camAt(d, p, size);
  return v === null ? 0 : sigmoid(v);
}

/**
 * How strongly to draw the heatmap at a point, 0 to 1: nothing where the evidence is under the
 * `review` level, and otherwise relative to the case's own strongest area, so a case the model is
 * sure of everywhere still shows where it looked hardest.
 */
export function heatAt(d: CartonDamage, p: Pt, review: number, size = DAMAGE_INPUT): number {
  const v = camAt(d, p, size);
  if (v === null || v <= logit(review)) return 0;
  let lo = Infinity, hi = -Infinity;
  for (const c of d.cam) {
    lo = Math.min(lo, c);
    hi = Math.max(hi, c);
  }
  return hi - lo < 1e-6 ? 1 : Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
}

/**
 * Model input planes (n images, 3 channels, size x size) mirrored left to right. Each case is also
 * scored mirrored and the two averaged: one look can fire on a shadow or a strip of background at
 * one side, and the average is steadier (it halved false alarms on our own photos and missed no more
 * damage on the test set).
 */
export function mirrorPlanes(data: Float32Array, size = DAMAGE_INPUT): Float32Array {
  const out = new Float32Array(data.length);
  for (let row = 0; row < data.length; row += size) {
    for (let x = 0; x < size; x++) out[row + x] = data[row + size - 1 - x];
  }
  return out;
}

/** A heatmap (n x n, row by row) mirrored left to right, to line a mirrored look up with the photo. */
export function mirrorCam(cam: Float32Array, n: number): Float32Array {
  return mirrorPlanes(cam, n);
}

/**
 * Where on the case the model looked hardest, as a box in photo pixels: the joined-up cells round its
 * strongest one that reach half its range. Coarse (each cell covers a good part of the case), so it says
 * which part to look at, not where a tear starts and ends. Null when the heatmap is flat.
 */
export function damageSpot(d: CartonDamage, box: Box, size = DAMAGE_INPUT): Box | null {
  const n = d.camSize;
  const cell = size / n;
  const toPhoto = (i: number, j: number): Pt => ({ x: (i * cell - d.fit.padX) / d.fit.scale + d.crop.x, y: (j * cell - d.fit.padY) / d.fit.scale + d.crop.y });
  // Only cells whose centre is on the case: the rest is padding, floor or the next case.
  const on = (i: number, j: number) => {
    const p = toPhoto(i + 0.5, j + 0.5);
    return i >= 0 && j >= 0 && i < n && j < n && p.x >= box[0] && p.x <= box[2] && p.y >= box[1] && p.y <= box[3];
  };
  const cells = Array.from({ length: n * n }, (_, k) => k).filter((k) => on(k % n, Math.floor(k / n)));
  if (!cells.length) return null;
  const top = cells.reduce((a, b) => (d.cam[b] > d.cam[a] ? b : a));
  const low = Math.min(...cells.map((k) => d.cam[k]));
  if (d.cam[top] - low < 1e-6) return null;
  const bar = (d.cam[top] + low) / 2;
  const region = new Set([top]);
  // A Set visits what is added while it is being walked, so this spreads until nothing next to it qualifies.
  for (const k of region) {
    const i = k % n, j = Math.floor(k / n);
    for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) if (on(a, b) && d.cam[b * n + a] >= bar) region.add(b * n + a);
  }
  const is = [...region].map((k) => k % n), js = [...region].map((k) => Math.floor(k / n));
  const a = toPhoto(Math.min(...is), Math.min(...js)), b = toPhoto(Math.max(...is) + 1, Math.max(...js) + 1);
  return [Math.max(box[0], a.x), Math.max(box[1], a.y), Math.min(box[2], b.x), Math.min(box[3], b.y)];
}

/** Shortest list of a case's own heatmap cells (centre on the case, not on a label) that still stands for it. */
const MIN_OWN_SHARE = 0.5;

/**
 * The case's damage verdict with its labels (boxes in photo pixels) left out. The model's score is the
 * average of its heatmap (train_damage.py), so a label's straight, sharp, high-contrast print, which the model
 * can take for a tear, counts there cell by cell. Each cell whose centre is on a label counts for no more than
 * the case's own cells do on average: a label can't make a case look damaged, though it never hides damage
 * found round it either. The score moves by the heatmap's change (on the logit scale, where the model averages);
 * the steadier `lowest` moves the same. Unchanged when no cell is on a label, or when labels cover so much of the
 * case that too little of it is left to go on.
 */
export function damageWithout(d: CartonDamage, box: Box, labels: readonly Box[], size = DAMAGE_INPUT): CartonDamage {
  if (!labels.length) return d;
  const n = d.camSize;
  const cell = size / n;
  const centre = (k: number): Pt => ({
    x: (((k % n) + 0.5) * cell - d.fit.padX) / d.fit.scale + d.crop.x,
    y: ((Math.floor(k / n) + 0.5) * cell - d.fit.padY) / d.fit.scale + d.crop.y,
  });
  const inside = (p: Pt, b: Box) => p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3];
  const own: number[] = [];
  const onLabel: number[] = [];
  for (let k = 0; k < n * n; k++) {
    const p = centre(k);
    if (!inside(p, box)) continue;
    (labels.some((b) => inside(p, b)) ? onLabel : own).push(k);
  }
  if (!onLabel.length || own.length < MIN_OWN_SHARE * (own.length + onLabel.length)) return d;
  const typical = own.reduce((s, k) => s + d.cam[k], 0) / own.length;
  const cam = Float32Array.from(d.cam);
  let change = 0;
  for (const k of onLabel) {
    if (cam[k] <= typical) continue;
    change += typical - cam[k];
    cam[k] = typical;
  }
  if (change === 0) return d;
  const shift = change / (n * n);
  const moved = (p: number) => sigmoid(logit(Math.min(1 - 1e-6, Math.max(1e-6, p))) + shift);
  const score = moved(d.score);
  return { ...d, score, lowest: Math.min(score, moved(d.lowest)), cam };
}
