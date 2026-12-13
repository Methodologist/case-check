/**
 * Which way a case is turned, read from the picture itself rather than from the model's mask.
 *
 * The model's masks are smooth blobs: they say well where a case is, but their outline wobbles by
 * several pixels and often runs into the gap beside the case, so the angle of the outline isn't
 * reliable to a few degrees. The case's own straight lines are: its edges, seams, tape and the
 * print on it all run along or across the case. Inside the mask we measure the brightness gradient
 * at every pixel (Scharr) and find the direction most of the strong gradients share, treating
 * directions a quarter turn apart as the same (a rectangle's two sides). This is the structure-tensor
 * idea with a 90° period instead of 180°.
 *
 * Perspective bends angles: in a photo taken a little off straight-down, a case's two directions are
 * no longer 90° apart in the picture. So the gradient directions are also kept as a histogram, which
 * the layer check turns into pallet millimetres (with the local perspective at that case) before
 * voting. See angleFromHistogram.
 */

/** A region on the model's 640 x 640 input: the mask's pixels inside its box. */
export interface MaskPixels {
  /** 1 where the mask is on, row-major, w x h. */
  on: Uint8Array;
  x0: number;
  y0: number;
  w: number;
  h: number;
}

export interface EdgeAngle {
  /** Dominant edge direction in (-45, 45] degrees, in image coordinates (y down). */
  deg: number;
  /**
   * Gradient strength by gradient direction: HIST_BINS bins over 0-180° (a gradient and its
   * opposite are the same edge). Lets the angle be re-voted after a change of view.
   */
  hist: Float32Array;
  /**
   * How strongly the edges agree, 0..1: near 1 for a crisp rectangle, near 0 for blur or edges
   * going every which way. Below MIN_EDGE_STRENGTH the angle isn't trusted.
   */
  strength: number;
}

/** Bins of the direction histogram (0.5° each). */
export const HIST_BINS = 360;

/**
 * Vote the dominant direction (mod 90°) from a direction histogram. `map` turns a gradient
 * direction in the photo into one in another view (for a perspective change, the inverse-transpose
 * of its local Jacobian: gradients are normals to edges).
 */
export function angleFromHistogram(hist: ArrayLike<number>, map?: (n: { x: number; y: number }) => { x: number; y: number }): { deg: number; strength: number } {
  let c = 0, s = 0, total = 0;
  for (let k = 0; k < hist.length; k++) {
    const w = hist[k];
    if (!w) continue;
    const t = ((k + 0.5) * Math.PI) / hist.length;
    let n = { x: Math.cos(t), y: Math.sin(t) };
    if (map) n = map(n);
    const a = 4 * Math.atan2(n.y, n.x);
    c += w * Math.cos(a);
    s += w * Math.sin(a);
    total += w;
  }
  if (total === 0) return { deg: 0, strength: 0 };
  let deg = (Math.atan2(s, c) * 45) / Math.PI;
  if (deg <= -45) deg += 90;
  return { deg, strength: Math.hypot(c, s) / total };
}

/** Below this agreement the edge angle is not used (the mask outline is used instead). */
export const MIN_EDGE_STRENGTH = 0.15;

/** Luminance of RGBA pixels (as from getImageData), 0..255. */
export function toGray(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let p = 0; p < out.length; p++) out[p] = 0.299 * rgba[p * 4] + 0.587 * rgba[p * 4 + 1] + 0.114 * rgba[p * 4 + 2];
  return out;
}

/**
 * Dominant edge angle of the pixels inside the mask, staying `inset` pixels away from the mask's
 * own edge (where it may spill into the gap and onto the neighbour's edge). Null if too few pixels.
 */
export function edgeAngle(gray: Float32Array, width: number, height: number, m: MaskPixels, inset = 2): EdgeAngle | null {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && m.on[y * m.w + x] === 1;
  const hist = new Float32Array(HIST_BINS);
  let n = 0;
  for (let y = 0; y < m.h; y++) {
    const gy0 = m.y0 + y;
    if (gy0 < 1 || gy0 >= height - 1) continue;
    for (let x = 0; x < m.w; x++) {
      const gx0 = m.x0 + x;
      if (gx0 < 1 || gx0 >= width - 1) continue;
      if (!inside(x, y) || !inside(x - inset, y) || !inside(x + inset, y) || !inside(x, y - inset) || !inside(x, y + inset)) continue;
      const p = gy0 * width + gx0;
      const tl = gray[p - width - 1], t = gray[p - width], tr = gray[p - width + 1];
      const l = gray[p - 1], r = gray[p + 1];
      const bl = gray[p + width - 1], b = gray[p + width], br = gray[p + width + 1];
      // Scharr kernels: like Sobel, but with weights chosen so the measured direction doesn't lean
      // towards the pixel grid (Sobel reads fine slanted detail as a little too square).
      const gx = 3 * (tr - tl) + 10 * (r - l) + 3 * (br - bl);
      const gy = 3 * (bl - tl) + 10 * (b - t) + 3 * (br - tr);
      const m2 = gx * gx + gy * gy;
      if (m2 === 0) continue;
      // Each pixel votes for its gradient direction, weighted by edge strength squared.
      let dir = Math.atan2(gy, gx);
      if (dir < 0) dir += Math.PI;
      hist[Math.min(HIST_BINS - 1, Math.floor((dir / Math.PI) * HIST_BINS))] += m2;
      n++;
    }
  }
  if (n < 50) return null;
  return { ...angleFromHistogram(hist), hist };
}
