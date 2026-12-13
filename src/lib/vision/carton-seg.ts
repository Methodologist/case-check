/**
 * Turning the carton model's raw output into cases on the photo. Pure math, no browser APIs, so it
 * runs in tests and checks against Ultralytics' own predictions.
 *
 * The model (YOLO segmentation, exported to ONNX at 640x640) gives two outputs:
 * - output0 [1, 37, N]: per candidate i, rows 0-3 are the box centre x, y, width and height in
 *   640-pixel input space, row 4 the carton score (0..1), rows 5-36 the 32 mask coefficients.
 * - output1 [1, 32, 160, 160]: 32 prototype masks. A candidate's mask is its coefficients times
 *   the prototypes, kept where the result is positive (sigmoid > 0.5) and inside its box.
 * Overlapping candidates for the same carton are removed with non-maximum suppression (NMS).
 */
import type { MaskPixels } from "./edge-angle";

export const INPUT_SIZE = 640;

/** How a photo is fitted into the square model input: scaled to fit, centred, grey bars around. */
export interface Letterbox {
  scale: number;
  padX: number;
  padY: number;
  /** Size of the scaled photo inside the square. */
  width: number;
  height: number;
}

export function letterbox(srcWidth: number, srcHeight: number, size = INPUT_SIZE): Letterbox {
  if (!(srcWidth > 0 && srcHeight > 0)) throw new Error(`Image size must be positive, got ${srcWidth}x${srcHeight}`);
  const scale = Math.min(size / srcWidth, size / srcHeight);
  const width = Math.round(srcWidth * scale);
  const height = Math.round(srcHeight * scale);
  return { scale, padX: Math.floor((size - width) / 2), padY: Math.floor((size - height) / 2), width, height };
}

/** Corner coordinates [x1, y1, x2, y2]. */
export type Box = [number, number, number, number];

export interface Detection {
  /** In model input space (640x640) until mapped with toImageBox. */
  box: Box;
  score: number;
  /** The 32 mask coefficients. */
  coeffs: Float32Array;
}

export interface DecodeOptions {
  /** Drop candidates scoring below this. */
  minScore?: number;
  /** Two boxes overlapping more than this (intersection over union) are the same carton. */
  iou?: number;
  maxDetections?: number;
}

export function iou(a: Box, b: Box): number {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/** Keep the best-scoring box of each overlapping group. Input need not be sorted. */
export function nms(dets: Detection[], iouThreshold: number, maxDetections = Infinity): Detection[] {
  const sorted = dets.toSorted((a, b) => b.score - a.score);
  const kept: Detection[] = [];
  for (const d of sorted) {
    if (kept.length >= maxDetections) break;
    if (kept.every((k) => iou(k.box, d.box) <= iouThreshold)) kept.push(d);
  }
  return kept;
}

/** Candidates from output0, after the score cut and NMS, best first. */
export function decodeDetections(output0: Float32Array, dims: readonly number[], opts: DecodeOptions = {}): Detection[] {
  const { minScore = 0.4, iou: iouThreshold = 0.7, maxDetections = 100 } = opts;
  const [, channels, n] = dims;
  if (dims.length !== 3 || channels < 5 || output0.length !== channels * n) {
    throw new Error(`Unexpected detection output shape [${dims.join(", ")}]`);
  }
  const nCoeffs = channels - 5;
  const at = (c: number, i: number) => output0[c * n + i];
  const candidates: Detection[] = [];
  for (let i = 0; i < n; i++) {
    const score = at(4, i);
    if (score < minScore) continue;
    const cx = at(0, i), cy = at(1, i), w = at(2, i), h = at(3, i);
    const coeffs = new Float32Array(nCoeffs);
    for (let k = 0; k < nCoeffs; k++) coeffs[k] = at(5 + k, i);
    candidates.push({ box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], score, coeffs });
  }
  return nms(candidates, iouThreshold, maxDetections);
}

/** A box from model input space back to the original photo's pixels, clipped to the photo. */
export function toImageBox(box: Box, lb: Letterbox, srcWidth: number, srcHeight: number): Box {
  const clip = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return [
    clip((box[0] - lb.padX) / lb.scale, srcWidth),
    clip((box[1] - lb.padY) / lb.scale, srcHeight),
    clip((box[2] - lb.padX) / lb.scale, srcWidth),
    clip((box[3] - lb.padY) / lb.scale, srcHeight),
  ];
}

/**
 * The carton's mask on the prototype grid (e.g. 160x160, covering the 640x640 input): 1 inside,
 * 0 outside. Only pixels inside the detection's box can be 1.
 */
export function maskFor(det: Detection, protos: Float32Array, protoDims: readonly number[]): Uint8Array {
  const [, nProtos, mh, mw] = protoDims;
  if (protoDims.length !== 4 || nProtos !== det.coeffs.length || protos.length !== nProtos * mh * mw) {
    throw new Error(`Prototype shape [${protoDims.join(", ")}] does not match ${det.coeffs.length} coefficients`);
  }
  const sx = mw / INPUT_SIZE, sy = mh / INPUT_SIZE;
  const x0 = Math.max(0, Math.floor(det.box[0] * sx)), x1 = Math.min(mw, Math.ceil(det.box[2] * sx));
  const y0 = Math.max(0, Math.floor(det.box[1] * sy)), y1 = Math.min(mh, Math.ceil(det.box[3] * sy));
  const mask = new Uint8Array(mh * mw);
  const plane = mh * mw;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = y * mw + x;
      let logit = 0;
      for (let k = 0; k < nProtos; k++) logit += det.coeffs[k] * protos[k * plane + p];
      if (logit > 0) mask[p] = 1;
    }
  }
  return mask;
}

/** A point in photo pixels. */
export interface Pt {
  x: number;
  y: number;
}

/**
 * The carton's outline at full model-input resolution, for measuring. The mask values (logits) on
 * the coarse grid are sampled bilinearly at every input pixel inside the box (as Ultralytics
 * upsamples masks) and cut at 0, which places the edge between grid cells instead of on them.
 * Returns the edge points (where a row or column scan switches in or out of the case) and the
 * area inside, both in photo pixels.
 */
export function maskOutline(det: Detection, protos: Float32Array, protoDims: readonly number[], lb: Letterbox): { points: Pt[]; areaPx: number } {
  return outlineOf(maskPixels(det, protos, protoDims), lb);
}

/** The mask at full model-input resolution inside the box (see maskOutline): 1 = case. */
export function maskPixels(det: Detection, protos: Float32Array, protoDims: readonly number[]): MaskPixels {
  const [, nProtos, mh, mw] = protoDims;
  if (protoDims.length !== 4 || nProtos !== det.coeffs.length || protos.length !== nProtos * mh * mw) {
    throw new Error(`Prototype shape [${protoDims.join(", ")}] does not match ${det.coeffs.length} coefficients`);
  }
  const plane = mh * mw;
  const sx = mw / INPUT_SIZE, sy = mh / INPUT_SIZE;
  // Logits on the grid, only where the bilinear samples inside the box can reach.
  const gx0 = Math.max(0, Math.floor(det.box[0] * sx) - 1), gx1 = Math.min(mw - 1, Math.ceil(det.box[2] * sx) + 1);
  const gy0 = Math.max(0, Math.floor(det.box[1] * sy) - 1), gy1 = Math.min(mh - 1, Math.ceil(det.box[3] * sy) + 1);
  const logit = new Float32Array(plane);
  for (let y = gy0; y <= gy1; y++) {
    for (let x = gx0; x <= gx1; x++) {
      const p = y * mw + x;
      let v = 0;
      for (let k = 0; k < nProtos; k++) v += det.coeffs[k] * protos[k * plane + p];
      logit[p] = v;
    }
  }
  const sample = (ix: number, iy: number) => {
    // Input pixel centre -> grid coordinates, where grid cell centres sit at i + 0.5.
    const fx = Math.min(Math.max((ix + 0.5) * sx - 0.5, 0), mw - 1);
    const fy = Math.min(Math.max((iy + 0.5) * sy - 0.5, 0), mh - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const x1 = Math.min(x0 + 1, mw - 1), y1 = Math.min(y0 + 1, mh - 1);
    const tx = fx - x0, ty = fy - y0;
    const top = logit[y0 * mw + x0] * (1 - tx) + logit[y0 * mw + x1] * tx;
    const bottom = logit[y1 * mw + x0] * (1 - tx) + logit[y1 * mw + x1] * tx;
    return top * (1 - ty) + bottom * ty;
  };
  const bx0 = Math.max(0, Math.floor(det.box[0])), bx1 = Math.min(INPUT_SIZE, Math.ceil(det.box[2]));
  const by0 = Math.max(0, Math.floor(det.box[1])), by1 = Math.min(INPUT_SIZE, Math.ceil(det.box[3]));
  const w = Math.max(0, bx1 - bx0), h = Math.max(0, by1 - by0);
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (sample(bx0 + x, by0 + y) > 0) on[y * w + x] = 1;
    }
  }
  return { on, x0: bx0, y0: by0, w, h };
}

/** Edge points and enclosed area of input-resolution mask pixels, in photo pixels. */
export function outlineOf(m: MaskPixels, lb: Letterbox): { points: Pt[]; areaPx: number } {
  const { on, x0: bx0, y0: by0, w, h } = m;
  if (w <= 0 || h <= 0) return { points: [], areaPx: 0 };
  let count = 0;
  for (const v of on) count += v;
  const toPhoto = (ix: number, iy: number): Pt => ({ x: (ix - lb.padX) / lb.scale, y: (iy - lb.padY) / lb.scale });
  const points: Pt[] = [];
  for (let y = 0; y < h; y++) {
    let prev = 0;
    for (let x = 0; x <= w; x++) {
      const cur = x < w ? on[y * w + x] : 0;
      if (cur !== prev) points.push(toPhoto(bx0 + x, by0 + y + 0.5)); // boundary between pixels x-1 and x
      prev = cur;
    }
  }
  for (let x = 0; x < w; x++) {
    let prev = 0;
    for (let y = 0; y <= h; y++) {
      const cur = y < h ? on[y * w + x] : 0;
      if (cur !== prev) points.push(toPhoto(bx0 + x + 0.5, by0 + y));
      prev = cur;
    }
  }
  return { points, areaPx: count / (lb.scale * lb.scale) };
}

/** Share of the mask grid covered: a quick sanity number (0..1). */
export function maskArea(mask: Uint8Array): number {
  let on = 0;
  for (const v of mask) on += v;
  return mask.length ? on / mask.length : 0;
}

/**
 * Pixels (RGB, row-major, 0..255) of the letterboxed square to the model's input: planar RGB
 * floats 0..1, shape [1, 3, size, size]. `rgba` is what a canvas's getImageData returns.
 */
export function toInputTensor(rgba: Uint8ClampedArray, size = INPUT_SIZE): Float32Array {
  if (rgba.length !== size * size * 4) throw new Error(`Expected ${size}x${size} RGBA pixels`);
  const plane = size * size;
  const out = new Float32Array(3 * plane);
  for (let p = 0; p < plane; p++) {
    out[p] = rgba[p * 4] / 255;
    out[plane + p] = rgba[p * 4 + 1] / 255;
    out[2 * plane + p] = rgba[p * 4 + 2] / 255;
  }
  return out;
}
