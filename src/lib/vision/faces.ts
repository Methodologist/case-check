/**
 * Face alignment: do neighbouring cases sit flush, front face to front face?
 *
 * In a tidy stack seen from the side, each case shows its front (its largest face to the camera)
 * and the fronts of neighbours in a row touch. The sides between neighbours are hidden by the
 * neighbour, wherever the camera stands; only the outer side of the last case in a row can show.
 * So a gap between two fronts, or a strip of side face showing between them, means a case is
 * turned, pushed in or pulled out. Measuring that needs no marker and no knowledge of where the
 * camera was, unlike estimating each case's turn in degrees.
 *
 * The other way round: a case at the end of a row that flares out touches its neighbour at the
 * front and opens a gap behind, so no gap shows, but its outer side does. A camera in front of the
 * stack can't see an end case's outer side (that side faces away from it), unless the camera
 * stands beyond that end. In an uncropped photo the camera is on the picture's centre line, so an
 * outer side showing on a case that isn't wholly past the centre line means the case is turned.
 *
 * The model outlines whole cases (front and side together). The faces are found from the picture:
 * the case's outer vertical edges and, if two faces show, the crease between them, which runs the
 * full height of the case and has different shading on each side (the faces catch the light
 * differently). Print makes short vertical edges, not full-height ones. A tall label can make
 * full-height edges, but it is a band: the case's own shade comes back past its far edge.
 */
import type { Verdict } from "../results/types";
import type { Box, Letterbox } from "./carton-seg";
import type { MaskPixels } from "./edge-angle";
import type { Seam } from "./seam";

/** Where a case's faces are, across the picture. x values in image pixels. */
export interface FaceSplit {
  /** Outer vertical edges of the case. */
  left: number;
  right: number;
  /** The crease between two faces, if two show. */
  crease: number | null;
  /** Which side the narrower (side) face is on, if two show. */
  side: "left" | "right" | null;
  /** x range of the largest face: the front. */
  front: [number, number];
}

/**
 * Narrowest case (in the model's 640-pixel input) whose faces are split and gaps measured. Its
 * edges are found to about ±2 pixels, so the 4% review limit (FACE_GAP) needs a case at least
 * ~60 pixels across to mean anything; narrower ones are left unchecked rather than guessed at.
 */
export const MIN_FACE_PX = 64;

/**
 * Lowest model confidence for a case to take part in the alignment checks. Below it the
 * detections are mostly not cases at all (a pallet deck, a strip of the top seen at a slant), and
 * one of those compared with real fronts reads as a case out of line. Such cases are left
 * unchecked, which makes the photo a review, never a pass.
 */
export const MIN_ALIGN_SCORE = 0.6;

/** Share of the case's rows a crease must run through, so print isn't taken for a face edge. */
const CREASE_COVERAGE = 0.7;
/** A crease's edge strength against the case's typical column (the median). */
const CREASE_CONTRAST = 3;
/** Minimum shading difference across a crease (grey levels, 0-255). */
const CREASE_SHADE = 6;

/**
 * Find a case's outer edges and the crease between its faces, on a grey image (the model's input).
 * Uses near-vertical edges only (horizontal gradient at least twice the vertical one), in the
 * middle 60% of the case's rows, where its top and bottom faces can't interfere. `ignore` leaves pixels
 * out altogether (a barcode or QR label found on the case: its edges are the label's, not the case's).
 */
export function splitFaces(gray: Float32Array, width: number, height: number, m: MaskPixels, ignore?: (x: number, y: number) => boolean): FaceSplit | null {
  if (m.w < MIN_FACE_PX || m.h < 12) return null;
  const pad = Math.max(3, Math.round(m.w * 0.04));
  const xa = Math.max(1, m.x0 - pad), xb = Math.min(width - 2, m.x0 + m.w - 1 + pad);
  const ya = Math.max(1, Math.round(m.y0 + m.h * 0.2)), yb = Math.min(height - 2, Math.round(m.y0 + m.h * 0.8));
  const cols = xb - xa + 1, rows = yb - ya + 1;
  if (cols < 12 || rows < 5) return null;
  const v = new Float32Array(cols * rows); // vertical-edge strength per pixel
  const profile = new Float32Array(cols);
  const skip = (x: number, y: number) => ignore !== undefined && ignore(x, y);
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      if (skip(x, y)) continue;
      const p = y * width + x;
      const gx = 3 * (gray[p - width + 1] - gray[p - width - 1]) + 10 * (gray[p + 1] - gray[p - 1]) + 3 * (gray[p + width + 1] - gray[p + width - 1]);
      const gy = 3 * (gray[p + width - 1] - gray[p - width - 1]) + 10 * (gray[p + width] - gray[p - width]) + 3 * (gray[p + width + 1] - gray[p - width + 1]);
      const e = Math.abs(gx) > 2 * Math.abs(gy) ? Math.abs(gx) : 0;
      v[(y - ya) * cols + (x - xa)] = e;
      profile[x - xa] += e / rows;
    }
  }
  const argmax = (from: number, to: number) => {
    let best = Math.max(0, from);
    for (let i = best; i <= Math.min(cols - 1, to); i++) if (profile[i] > profile[best]) best = i;
    return best;
  };
  // Outer edges: the strongest vertical line near each end of the case.
  const span = m.w;
  const L = argmax(0, m.x0 - xa + Math.round(span * 0.15));
  const R = argmax(m.x0 - xa + Math.round(span * 0.85), cols - 1);
  const left = xa + L + 0.5, right = xa + R + 0.5;
  if (right - left < 10) return null;

  // Crease: a line inside that is full-height and has different shading on each side. It may be
  // close to an outer edge (a slightly turned case shows a narrow side), so it must also be a line
  // of its own: the edge strength dips well below it on both sides, between it and the edges.
  // A label (or any printed panel) passes those tests too, at each of its edges: what tells it
  // apart is that it is a band. Past its far edge the shading returns to what it was on the near
  // side, while a real side face keeps its own shade out to the case's edge. So each candidate
  // line, strongest first, is checked for being one edge of a band, and the strongest line that
  // passes every test is the crease.
  const margin = Math.max(3, Math.round((R - L) * 0.04));
  const inner0 = L + margin, inner1 = R - margin;
  let crease: number | null = null;
  if (inner1 > inner0) {
    const dip = (from: number, to: number) => {
      let low = Infinity;
      for (let i = from; i <= to; i++) low = Math.min(low, profile[i]);
      return low;
    };
    const sorted = Array.from(profile.subarray(inner0, inner1 + 1)).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1] || 1e-9;
    // Mean grey of a strip of columns, kept inside the case's own outer edges: a strip reaching past
    // them would pick up the seam or the next case and see a shade change that isn't there.
    // An outer edge is a few columns wide (a seam, a shadow, a blurred step): step in past it.
    let lo = L + 1, hi = R - 1;
    while (lo < R && profile[lo] >= 0.25 * profile[L]) lo++;
    while (hi > L && profile[hi] >= 0.25 * profile[R]) hi--;
    const inLo = xa + lo, inHi = xa + hi;
    const shade = (from: number, to: number): number | null => {
      const a = Math.max(inLo, from), b = Math.min(inHi, to);
      if (b - a < 1) return null;
      let s = 0, n = 0;
      for (let y = ya; y <= yb; y++) for (let x = a; x <= b; x++) if (!skip(x, y)) { s += gray[y * width + x]; n++; }
      return n ? s / n : null;
    };
    const strip = Math.max(3, Math.round((R - L) * 0.06));
    const isPeak = (i: number) =>
      profile[i] > 0 && profile[i] >= profile[Math.max(0, i - 1)] && profile[i] >= profile[Math.min(cols - 1, i + 1)];
    // Mean grey of each column over the same rows, for following the shade across the case.
    const column = new Float32Array(cols);
    const counted = new Uint16Array(cols);
    for (let y = ya; y <= yb; y++) for (let i = 0; i < cols; i++) if (!skip(xa + i, y)) { column[i] += gray[y * width + xa + i]; counted[i]++; }
    for (let i = 0; i < cols; i++) column[i] = counted[i] ? column[i] / counted[i] : column[Math.max(0, i - 1)];
    const col = (i: number) => column[Math.min(cols - 1, Math.max(0, i))];
    /**
     * Whether line K is one edge of a band (a label or printed panel): going away from K on the
     * side whose shade differs, some later line inside the case steps the shade back to the other
     * side's: label-like just before it, the other side's shade just after. A side face keeps its
     * own shade out to the case's edge, and lighting that drifts across a face (a gradual change,
     * with no line) doesn't count. Checking every line, not only the next, isn't thrown by print
     * inside the label.
     */
    const bandEdge = (K: number) => {
      const k = xa + K;
      const leftShade = shade(k - 1 - strip, k - 2);
      const rightShade = shade(k + 2, k + 1 + strip);
      if (leftShade === null || rightShade === null) return false;
      for (const dir of [-1, 1] as const) {
        const near = dir < 0 ? leftShade : rightShade;
        const opposite = dir < 0 ? rightShade : leftShade;
        const tolerance = 0.5 * Math.abs(near - opposite);
        // Lines up to the outer edge's own width (lo..hi), so the case's edge itself isn't one.
        for (let j = K + dir * 2; dir < 0 ? j >= lo : j <= hi; j += dir) {
          if (!isPeak(j) || profile[j] < 0.3 * profile[K]) continue;
          const before = (col(j - 3 * dir) + col(j - 2 * dir)) / 2;
          const after = Math.min(Math.abs(col(j + 2 * dir) - opposite), Math.abs(col(j + 3 * dir) - opposite));
          if (Math.abs(before - near) < Math.abs(before - opposite) && after < tolerance) return true;
        }
      }
      return false;
    };
    const passes = (K: number) => {
      if (!(dip(L, K) < 0.5 * profile[K] && dip(K, R) < 0.5 * profile[K])) return false;
      if (profile[K] < CREASE_CONTRAST * median) return false;
      // Rows a label hides don't count either way.
      let covered = 0, seen = 0;
      for (let r = 0; r < rows; r++) {
        if (skip(xa + K, ya + r)) continue;
        seen++;
        const here = Math.max(v[r * cols + K], K > 0 ? v[r * cols + K - 1] : 0, K < cols - 1 ? v[r * cols + K + 1] : 0);
        if (here >= 0.4 * profile[K]) covered++;
      }
      if (!seen || covered / seen < CREASE_COVERAGE) return false;
      const k = xa + K;
      const a = shade(k - 1 - strip, k - 2), b = shade(k + 2, k + 1 + strip);
      if (a === null || b === null || Math.abs(a - b) < CREASE_SHADE) return false;
      return !bandEdge(K);
    };
    const candidates: number[] = [];
    for (let i = inner0; i <= inner1; i++) if (isPeak(i)) candidates.push(i);
    candidates.sort((a, b) => profile[b] - profile[a]);
    const K = candidates.slice(0, 8).find(passes);
    if (K !== undefined) crease = xa + K + 0.5;
  }
  if (crease === null) return { left, right, crease: null, side: null, front: [left, right] };
  const side = crease - left < right - crease ? "left" : "right";
  return { left, right, crease, side, front: side === "left" ? [crease, right] : [left, crease] };
}

/** The mask cut down to the front face's columns, to read the front's own edge angle. */
export function frontMask(m: MaskPixels, f: FaceSplit): MaskPixels {
  const on = new Uint8Array(m.on);
  const a = Math.ceil(f.front[0]) - m.x0, b = Math.floor(f.front[1]) - m.x0;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (x < a || x > b) on[y * m.w + x] = 0;
  return { ...m, on };
}

/** From model-input pixels to photo pixels (x only: faces are split across the picture). */
export function facesToPhoto(f: FaceSplit, lb: Letterbox): FaceSplit {
  const x = (v: number) => (v - lb.padX) / lb.scale;
  return { left: x(f.left), right: x(f.right), crease: f.crease === null ? null : x(f.crease), side: f.side, front: [x(f.front[0]), x(f.front[1])] };
}

/**
 * Gap limits as a share of a case's front width. About the layer shift limits (LIMITS.slotShiftMm,
 * 15 and 30 mm) on a 400 mm case, rounded; without a marker on the face there are no millimetres.
 */
export const FACE_GAP = { review: 0.04, fail: 0.08 };

export interface FaceGap {
  /** Indexes of the two neighbouring cases, left then right. */
  a: number;
  b: number;
  /** Space between the two fronts, in photo pixels (negative: they overlap in the picture). */
  gapPx: number;
  /** The gap as a share of the two fronts' average width, at its widest. */
  share: number;
  /** When the gap followed from top to bottom is the wider reading: which end is widest, and its edges. */
  seam: { widest: "top" | "bottom"; middleShare: number; corners: Seam["corners"] } | null;
  /** Whether a side face shows between them (one of them turned, or not pushed in line). */
  sideShowing: boolean;
  /**
   * The outlines are apart but nothing between them is darker than the cases (tape or a label over the
   * seam): the gap can't be measured, so it is a review at most, never a fail from the outlines alone.
   */
  covered: boolean;
  verdict: Verdict;
  /** Where to draw it: the gap's x range and the rows the two cases share, photo pixels. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A case at the end of a row whose outer side shows: turned outward, the gap is behind it. */
export interface FaceFlare {
  index: number;
  side: "left" | "right";
  /** Width of the side face as a share of the front's width. */
  share: number;
  verdict: Verdict;
  /** The side face's x range and the case's rows, photo pixels, for drawing. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface FaceAlignment {
  /** Rows of case indexes, top to bottom, each left to right. */
  rows: number[][];
  gaps: FaceGap[];
  flares: FaceFlare[];
  /**
   * End cases whose outer side shows but that sit wholly past the photo's centre line on that
   * side, where the camera may simply have seen round them: they can't be judged.
   */
  unclear: number[];
}

/**
 * The cases as seen from above (a layer photo): only their tops show, so no side face can appear between
 * two of them. A "side" the face split finds there is tape or print at a case's edge, whose bright edge
 * reads as a crease (on our photos it came and went with a pixel of resizing), so each case's whole
 * outline is its top, and gaps are measured from the outlines and the seam between them.
 */
export function topsOnly<T extends { faces: FaceSplit | null }>(cases: readonly T[]): T[] {
  return cases.map((c) => (c.faces ? { ...c, faces: { ...c.faces, crease: null, side: null, front: [c.faces.left, c.faces.right] as [number, number] } } : c));
}

const level = (share: number): Verdict => (share > FACE_GAP.fail ? "fail" : share > FACE_GAP.review ? "review" : "pass");

/**
 * Group cases into rows (boxes overlapping by at least half their height), measure the space
 * between each pair of neighbouring fronts, and look for end cases whose outer side shows.
 * `photoWidth` locates the camera: on the photo's centre line (an uncropped photo).
 * `seamOf` follows the gap between two neighbours from top to bottom (seam.ts), if it can be seen.
 * A gap open at one end only is a review, however wide that end: the case is a little turned. It
 * is a fail when the gap is over the fail limit halfway up too, so the cases really are apart.
 * A seam followed narrower than the space between the fronts means the outlines stopped short of
 * the cases' edges (tape, a label or print over the seam), so the seam is the reading, unless a side
 * face shows between them: then the light strip is a turned case's side, and the fronts' gap stands.
 */
export function faceAlignment(
  cases: readonly { box: Box; faces: FaceSplit | null; score?: number }[],
  photoWidth: number,
  seamOf?: (a: number, b: number) => Seam | "covered" | null,
): FaceAlignment {
  const idx = cases.flatMap((c, i) => (c.faces && (c.score ?? 1) >= MIN_ALIGN_SCORE ? [i] : [])).sort((i, j) => cases[i].box[1] + cases[i].box[3] - cases[j].box[1] - cases[j].box[3]);
  const rows: { members: number[]; y0: number; y1: number }[] = [];
  for (const i of idx) {
    const [, y0, , y1] = cases[i].box;
    const row = rows.find((r) => Math.min(r.y1, y1) - Math.max(r.y0, y0) >= 0.5 * Math.min(r.y1 - r.y0, y1 - y0));
    if (row) {
      row.members.push(i);
      // Keep the row's span as the average, so a tall neighbour doesn't pull the next row in.
      row.y0 = (row.y0 * (row.members.length - 1) + y0) / row.members.length;
      row.y1 = (row.y1 * (row.members.length - 1) + y1) / row.members.length;
    } else rows.push({ members: [i], y0, y1 });
  }
  const gaps: FaceGap[] = [];
  const out = rows.map((r) => {
    const members = r.members.sort((i, j) => cases[i].faces!.front[0] - cases[j].faces!.front[0]);
    for (let k = 0; k + 1 < members.length; k++) {
      const a = members[k], b = members[k + 1];
      const fa = cases[a].faces!, fb = cases[b].faces!;
      const gapPx = fb.front[0] - fa.front[1];
      const width = (fa.front[1] - fa.front[0] + fb.front[1] - fb.front[0]) / 2;
      const fronts = gapPx / width;
      const found = seamOf?.(a, b) ?? null;
      const s = found === "covered" ? null : found;
      const sideShowing = fa.side === "right" || fb.side === "left";
      const widest = s ? Math.max(s.top, s.bottom) / width : 0;
      // The outlines stopped short of the cases' edges: the seam between them is narrower than they say.
      const short = !!s && !sideShowing && widest < fronts;
      const seam = s && (widest > fronts || short) ? { widest: s.top > s.bottom ? ("top" as const) : ("bottom" as const), middleShare: s.middle / width, corners: s.corners } : null;
      const share = seam ? widest : fronts;
      const covered = found === "covered" && !sideShowing && level(fronts) !== "pass";
      const verdict: Verdict = covered
        ? "review"
        : seam && level(Math.max(short ? 0 : fronts, seam.middleShare)) !== "fail"
          ? widest > FACE_GAP.review
            ? "review"
            : "pass"
          : level(share);
      gaps.push({
        a,
        b,
        gapPx,
        share,
        seam,
        sideShowing,
        covered,
        verdict,
        x0: fa.front[1],
        x1: fb.front[0],
        y0: Math.max(cases[a].box[1], cases[b].box[1]),
        y1: Math.min(cases[a].box[3], cases[b].box[3]),
      });
    }
    return members;
  });

  const flares: FaceFlare[] = [];
  const unclear: number[] = [];
  const centre = photoWidth / 2;
  for (const members of out) {
    const ends: [number, "left" | "right"][] = [[members[0], "left"], [members[members.length - 1], "right"]];
    for (const [i, end] of ends) {
      const f = cases[i].faces!;
      if (f.side !== end || f.crease === null) continue;
      // Wholly past the centre line on that side: the camera could have seen round the case.
      if (end === "left" ? f.left >= centre : f.right <= centre) {
        unclear.push(i);
        continue;
      }
      const sideW = end === "left" ? f.crease - f.left : f.right - f.crease;
      const share = sideW / (f.front[1] - f.front[0]);
      const [x0, x1] = end === "left" ? [f.left, f.crease] : [f.crease, f.right];
      flares.push({ index: i, side: end, share, verdict: level(share), x0, x1, y0: cases[i].box[1], y1: cases[i].box[3] });
    }
  }
  return { rows: out, gaps, flares, unclear };
}
