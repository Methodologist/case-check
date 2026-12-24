/**
 * The gap between two neighbouring cases, measured from the dark line between them at several
 * heights. One vertical edge per case (splitFaces in faces.ts) can't see a gap that opens towards
 * one end: no single column follows a leaning edge, and both cases' edges can land on the same
 * dark line, which reads as no gap at all. Here the line between the two outlines is followed
 * from top to bottom, and at each height the gap is as wide as the dark dip in the picture.
 *
 * The outlines can also stop short of a case's edge where tape or a label runs over the seam (the
 * model doesn't take shiny tape for cardboard), which leaves a false gap between them. The dark
 * line still shows where the tape isn't; where nothing between the outlines is darker than the
 * cases at most heights, the seam is "covered" and can't be measured.
 */
import type { Point } from "../scale";
import type { Carton, CartonResult } from "./carton-model";
import { INPUT_SIZE, type Letterbox } from "./carton-seg";
import { frontDeg } from "./layer";
import { minAreaRect, rectAtAngle } from "./measure";
import { fitOutline } from "./outline-fit";

/** A gap's two edges, as straight lines. Widths in photo pixels, with the blur taken off. */
export interface Seam {
  top: number;
  middle: number;
  bottom: number;
  /** The gap's corners in the photo: top-left, top-right, bottom-right, bottom-left. */
  corners: Point[];
}

/** A side of a case, from its upper to its lower end. */
export type Side = [Point, Point];

/** Heights measured along the sides the two cases share, leaving out the rounded corners. */
const BANDS = 9;
const END_SKIP = 0.06;
/** Fewer heights than this with a clear dip (tape across the gap, no shadow) and it isn't judged. */
const MIN_BANDS = 6;
/** How far past the outlines' sides to look, as a share of a case's width: the dip, then the cases' own shade. */
const DIP_REACH = 0.05;
const SHADE_REACH = 0.14;
/** How much darker than both cases the gap must be (grey levels, 0-255). */
const MIN_DIP = 15;
/**
 * Outlines further apart or overlapping more than this aren't two cases with a seam between them. Wide
 * enough for outlines that stop short at tape across the seam (40% of a case apart on our photos).
 */
const MAX_APART = 0.5;
/** Width a closed seam shows in the model's input from blur alone, in input pixels. */
const BLUR_PX = 2;
/** Samples per input pixel. */
const STEPS = 4;

const xAt = ([a, b]: Side, y: number) => a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y || 1);

const median = (v: readonly number[]) => {
  const s = v.toSorted((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A line through the points by median slope, so a few bad heights (tape, print) don't bend it. */
function medianLine(ys: readonly number[], xs: readonly number[]): (y: number) => number {
  const slopes: number[] = [];
  for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length; j++) slopes.push((xs[j] - xs[i]) / (ys[j] - ys[i]));
  const b = median(slopes), a = median(xs.map((x, i) => x - b * ys[i]));
  return (y) => a + b * y;
}

/**
 * The gap between the right side of one case and the left side of the next. `gray` is the model's
 * letterboxed input; the sides and `caseWidth` are in photo pixels. "covered" when, at most heights,
 * nothing between the outlines is darker than the cases (tape or a label over the seam, or a light
 * strip); null when there is no clear dark line to measure for another reason.
 */
export function measureSeam(gray: ArrayLike<number>, lb: Letterbox, right: Side, left: Side, caseWidth: number): Seam | "covered" | null {
  const y0 = Math.max(right[0].y, left[0].y), y1 = Math.min(right[1].y, left[1].y);
  const midY = (y0 + y1) / 2;
  if (y1 <= y0 || Math.abs(xAt(left, midY) - xAt(right, midY)) > MAX_APART * caseWidth) return null;
  const centre = (y: number) => (xAt(right, y) + xAt(left, y)) / 2;
  const step = 1 / (lb.scale * STEPS);
  const grey = (x: number, row: number) => {
    const p = Math.min(INPUT_SIZE - 1.001, Math.max(0, x * lb.scale + lb.padX - 0.5)), i = Math.floor(p), f = p - i;
    return gray[row * INPUT_SIZE + i] * (1 - f) + gray[row * INPUT_SIZE + i + 1] * f;
  };

  const ys: number[] = [], as: number[] = [], bs: number[] = [];
  let light = 0; // heights where nothing between the outlines is darker than the cases
  for (let k = 0; k < BANDS; k++) {
    const y = y0 + (y1 - y0) * (END_SKIP + ((1 - 2 * END_SKIP) * k) / (BANDS - 1));
    const lo = Math.min(xAt(right, y), xAt(left, y)), hi = Math.max(xAt(right, y), xAt(left, y));
    const from = lo - SHADE_REACH * caseWidth;
    const n = Math.floor((hi + SHADE_REACH * caseWidth - from) / step);
    // Mean of five rows, each shifted along the seam so a leaning gap isn't smeared wider.
    const row = Math.floor(y * lb.scale + lb.padY);
    const rows = [-2, -1, 0, 1, 2].map((d) => row + d).filter((r) => r >= 0 && r < INPUT_SIZE);
    const profile = Array.from({ length: n }, (_, i) =>
      rows.reduce((s, r) => s + grey(from + i * step + centre((r + 0.5 - lb.padY) / lb.scale) - centre(y), r), 0) / rows.length,
    );
    const dipLo = lo - DIP_REACH * caseWidth, dipHi = hi + DIP_REACH * caseWidth;
    const shade = (inside: (x: number) => boolean) => median(profile.filter((_, i) => inside(from + i * step)));
    const shadeL = shade((x) => x < dipLo), shadeR = shade((x) => x > dipHi);
    let low = -1;
    profile.forEach((v, i) => {
      const x = from + i * step;
      if (x > dipLo && x < dipHi && (low < 0 || v < profile[low])) low = i;
    });
    if (low < 0) continue;
    if (Math.min(shadeL, shadeR) - profile[low] < MIN_DIP) {
      light++;
      continue;
    }
    // Each edge is where the grey is halfway between the case's own shade and the darkest point.
    let a = low, b = low;
    while (a > 0 && profile[a] < (shadeL + profile[low]) / 2) a--;
    while (b < n - 1 && profile[b] < (shadeR + profile[low]) / 2) b++;
    ys.push(y);
    as.push(from + a * step);
    bs.push(from + b * step);
  }
  if (ys.length < MIN_BANDS) return light > 0 && ys.length + light >= MIN_BANDS ? "covered" : null;

  const edgeA = medianLine(ys, as), edgeB = medianLine(ys, bs);
  const blur = BLUR_PX / lb.scale;
  const width = (y: number) => Math.sqrt(Math.max(0, Math.max(0, edgeB(y) - edgeA(y)) ** 2 - blur ** 2));
  const t = y0 + (y1 - y0) * END_SKIP, b = y1 - (y1 - y0) * END_SKIP;
  return {
    top: width(t),
    middle: width(midY),
    bottom: width(b),
    corners: [{ x: edgeA(y0), y: y0 }, { x: edgeB(y0), y: y0 }, { x: edgeB(y1), y: y1 }, { x: edgeA(y1), y: y1 }],
  };
}

/** A case's left or right side, from the straight lines fitted to its outline. */
function sideOf(c: Carton, which: "left" | "right"): Side | null {
  const deg = frontDeg(c);
  const rect = deg === null ? minAreaRect(c.outline.points) : rectAtAngle(c.outline.points, deg);
  if (!rect) return null;
  const q = fitOutline(c.outline.points, rect).toSorted((a, b) => a.x - b.x);
  const [a, b] = which === "left" ? q.slice(0, 2) : q.slice(2);
  return a.y <= b.y ? [a, b] : [b, a];
}

/** The gap between cases `a` (left) and `b` (right) of a photo; "covered" or null if it can't be measured. */
export function seamBetween(result: CartonResult, a: number, b: number): Seam | "covered" | null {
  const ca = result.cartons[a], cb = result.cartons[b];
  if (!result.gray || !ca.faces || !cb.faces) return null;
  const right = sideOf(ca, "right"), left = sideOf(cb, "left");
  if (!right || !left) return null;
  const width = (ca.faces.front[1] - ca.faces.front[0] + cb.faces.front[1] - cb.faces.front[0]) / 2;
  return measureSeam(result.gray, result.letterbox, right, left, width);
}
