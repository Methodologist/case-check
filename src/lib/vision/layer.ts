/**
 * Orientation and alignment: is each case where the pallet pattern says, and turned the right way?
 *
 * Layer check (absolute). Markers 0-3 mark the pallet's four corners. Their centres give a
 * homography, the mapping from photo pixels to pallet millimetres that undoes the camera's
 * perspective, so each case outline can be measured in pallet millimetres and compared with its
 * planned slot: how far it moved (dx, dy), how far it turned, whether it is there at all. The rules
 * in results/judge.ts then decide pass, review or fail.
 *
 * Relative check (no markers). For any photo with several flat-looking case outlines, compare each
 * case's angle in the picture with the others: one case turned against its neighbours stands out
 * without knowing anything about the pallet. It can't say a whole layer is turned, or by how many
 * millimetres a case moved; the layer check can.
 *
 * Limits of a 2D photo: the markers must lie at the height of the layer's top (corner posts or a
 * squaring frame, for example). A marker lower than the cases makes everything look shifted outward,
 * because nearer things look bigger.
 */
import { judgeLayer, LIMITS } from "../results/judge";
import type { LayerPattern, PalletSize, Rect } from "../results/patterns";
import type { Finding, SlotMeasurement, Verdict } from "../results/types";
import type { Point } from "../scale";
import type { SeenMarker } from "./aim";
import type { Box } from "./carton-seg";
import { angleFromHistogram, MIN_EDGE_STRENGTH, type EdgeAngle } from "./edge-angle";
import { type FaceSplit, MIN_ALIGN_SCORE } from "./faces";
import { centroid, minAreaRect, MIN_FILL, outlineFill, rectAtAngle, type RotatedRect } from "./measure";
import { outlineDeg } from "./outline-fit";

/** A 3 x 3 projective transform, row-major, with the last entry scaled to 1. */
export type Homography = readonly number[];

/** Solve A x = b by Gaussian elimination with partial pivoting; null if A is singular. */
function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * The homography taking four `src` points to four `dst` points (the direct linear transform).
 * Null when three of the points are in a line, so no such mapping exists.
 */
export function solveHomography(src: readonly Point[], dst: readonly Point[]): Homography | null {
  if (src.length !== 4 || dst.length !== 4) throw new Error("A homography needs exactly 4 point pairs");
  // Hartley normalisation: centre each point set and scale it to about unit size before solving.
  // Raw pixel and millimetre values in the thousands make the equations badly conditioned.
  const ns = normaliser(src), nd = normaliser(dst);
  const a: number[][] = [];
  const b: number[] = [];
  src.forEach((p, i) => {
    const { x, y } = ns.apply(p);
    const { x: u, y: v } = nd.apply(dst[i]);
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  });
  const h = solve(a, b);
  if (!h || !h.every(Number.isFinite)) return null;
  // Undo the normalisation: H = Nd^-1 * Hn * Ns.
  const full = mul(mul(nd.inverse, [...h, 1]), ns.matrix);
  return Math.abs(full[8]) < 1e-12 ? null : full.map((v) => v / full[8]);
}

function normaliser(pts: readonly Point[]) {
  const c = centroid(pts);
  const mean = pts.reduce((s, p) => s + Math.hypot(p.x - c.x, p.y - c.y), 0) / pts.length || 1;
  const s = Math.SQRT2 / mean;
  return {
    apply: (p: Point): Point => ({ x: (p.x - c.x) * s, y: (p.y - c.y) * s }),
    matrix: [s, 0, -s * c.x, 0, s, -s * c.y, 0, 0, 1],
    inverse: [1 / s, 0, c.x, 0, 1 / s, c.y, 0, 0, 1],
  };
}

function mul(p: readonly number[], q: readonly number[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out.push(p[r * 3] * q[c] + p[r * 3 + 1] * q[3 + c] + p[r * 3 + 2] * q[6 + c]);
  return out;
}

export function project(h: Homography, p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

export function invertHomography(h: Homography): Homography | null {
  const [a, b, c, d, e, f, g, i, k] = h;
  const adj = [e * k - f * i, c * i - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * i - e * g, b * g - a * i, a * e - b * d];
  const det = a * adj[0] + b * adj[3] + c * adj[6];
  if (Math.abs(det) < 1e-12 || Math.abs(adj[8]) < 1e-12) return null;
  return adj.map((v) => v / adj[8]);
}

/** Angle in degrees, folded into (-90, 90]: a line at 100° is the same line as one at -80°. */
export function foldHalfTurn(deg: number): number {
  let a = deg % 180;
  if (a <= -90) a += 180;
  if (a > 90) a -= 180;
  return a;
}

/** Direction of the rectangle's long side, in (-90, 90]. */
export function longAxisDeg(r: RotatedRect): number {
  return foldHalfTurn(r.width >= r.height ? r.angleDeg : r.angleDeg + 90);
}

/** Where markers 0-3 sit on the pallet: their centres on its corners, clockwise from the top-left. */
export function palletCorners(pallet: PalletSize): Point[] {
  return [
    { x: 0, y: 0 },
    { x: pallet.lengthMm, y: 0 },
    { x: pallet.lengthMm, y: pallet.widthMm },
    { x: 0, y: pallet.widthMm },
  ];
}

/**
 * The centre of a square seen in perspective: where its diagonals cross. (The average of the
 * four corners is off-centre in perspective, because the nearer half of the square looks bigger.)
 */
export function quadCentre(q: readonly Point[]): Point {
  const [a, b, c, d] = q;
  const r = { x: c.x - a.x, y: c.y - a.y }, s = { x: d.x - b.x, y: d.y - b.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return centroid(q);
  const t = ((b.x - a.x) * s.y - (b.y - a.y) * s.x) / den;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

const signedArea = (q: readonly Point[]) => q.reduce((s, p, i) => s + p.x * q[(i + 1) % q.length].y - q[(i + 1) % q.length].x * p.y, 0) / 2;

/** Whether the four points make a convex shape going the same way round as the pallet corners. */
function inOrder(q: readonly Point[]): boolean {
  return q.every((p, i) => {
    const a = q[(i + 1) % 4], b = q[(i + 2) % 4];
    return (a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x) > 0;
  }) && signedArea(q) > 0;
}

/** One case seen in the photo, measured in pallet millimetres. */
export interface PlacedCase {
  centerMm: Point;
  lengthMm: number;
  widthMm: number;
  /** Long-side direction on the pallet: 0 = along its length (x), 90 = across it. */
  axisDeg: number;
  /** Its rectangle, worked out on the pallet and drawn back onto the photo (photo pixels). */
  cornersPx: Point[];
  /** A line along its long side, in photo pixels. */
  axisPx: [Point, Point];
}

export interface SlotResult extends SlotMeasurement {
  /** Index of the case (in the model's list) matched to this slot, or -1 when the slot is empty. */
  caseIndex: number;
  verdict: Verdict;
  /** The planned slot's corners in photo pixels, for drawing. */
  plannedPx: Point[];
}

export interface LayerAnalysis {
  slots: SlotResult[];
  findings: Finding[];
  verdict: Verdict;
  /** Per case in the model's list: its measurement on the pallet, or null if it couldn't be placed. */
  placed: (PlacedCase | null)[];
  /** Cases on the pallet that match no slot (an extra case, or one moved too far to tell). */
  extra: number[];
}

export type LayerOutcome = { ok: true; layer: LayerAnalysis } | { ok: false; reason: string };

interface SeenCase {
  box: Box;
  outline: { points: readonly Point[]; areaPx: number };
  /** The case's own edge direction in the photo (see edge-angle.ts), if measured. */
  edge?: EdgeAngle | null;
  faces?: FaceSplit | null;
}

/** The edge angle when the edges agree well enough to trust it, else null. */
export function trustedEdgeDeg(c: { edge?: EdgeAngle | null }): number | null {
  return c.edge && c.edge.strength >= MIN_EDGE_STRENGTH ? c.edge.deg : null;
}

/**
 * Lines further than this from a clean outline's sides aren't the case's edges. Set on photos of
 * straight taped cases, where creases and a lifted, shiny corner read up to 15° off: at 2° none
 * of them was flagged, and turned cases were still found.
 */
const MAX_LINE_VS_OUTLINE_DEG = 2;

/**
 * A side face narrower than this share of the front doesn't count as a second face here: it is too
 * thin to change the outline's direction, and it can be the dark gap beside the case, not a face.
 */
const MIN_SIDE_SHARE = 0.1;

function showsTwoFaces(f: FaceSplit | null | undefined): boolean {
  if (!f || f.crease === null) return false;
  const side = f.side === "left" ? f.crease - f.left : f.right - f.crease;
  return side >= MIN_SIDE_SHARE * (f.front[1] - f.front[0]);
}

/** Whether the outline is a clean rectangle of one face, so its sides show the case's direction. */
const outlineShowsAngle = (c: Pick<SeenCase, "outline" | "faces">) => !showsTwoFaces(c.faces) && outlineFill(c.outline) >= MIN_FILL;

/**
 * The line angle checked against the outline's sides. Lines are the finer measure, but the
 * strongest ones on a taped case can be creases in the tape. When the two disagree and the outline
 * is clean, the outline is right. A ragged outline settles nothing, so the lines are kept.
 */
function checkedDeg(lineDeg: number | null, points: readonly Point[], c: Pick<SeenCase, "outline" | "faces">): number | null {
  if (!outlineShowsAngle(c)) return lineDeg;
  const sides = outlineDeg(points);
  if (sides === null) return lineDeg;
  return lineDeg === null || Math.abs(foldQuarterTurn(lineDeg - sides)) > MAX_LINE_VS_OUTLINE_DEG ? sides : lineDeg;
}

/**
 * The case's rectangle in the photo: at its edge angle when that is trusted (the mask outline only
 * gives the extent), otherwise the outline's own smallest rectangle.
 */
export function caseRect(c: SeenCase): RotatedRect | null {
  const deg = checkedDeg(trustedEdgeDeg(c), c.outline.points, c);
  return deg === null ? minAreaRect(c.outline.points) : rectAtAngle(c.outline.points, deg);
}

const worst = (vs: readonly Verdict[]): Verdict => (vs.includes("fail") ? "fail" : vs.includes("review") ? "review" : "pass");
const rectCorners = (r: Rect): Point[] => [
  { x: r.x, y: r.y },
  { x: r.x + r.w, y: r.y },
  { x: r.x + r.w, y: r.y + r.h },
  { x: r.x, y: r.y + r.h },
];

/**
 * The case's edge direction on the pallet (mod 90°), from its photo direction histogram. Gradients
 * are normals to edges, so they change with the inverse transpose of the homography's local
 * Jacobian at the case. This undoes perspective exactly where the photo-space angle can't: in a
 * tilted photo a case's two sides aren't at right angles in the picture.
 */
export function edgeDegOnPallet(edge: EdgeAngle, at: Point, toMm: Homography): number {
  const p0 = project(toMm, at), px = project(toMm, { x: at.x + 1, y: at.y }), py = project(toMm, { x: at.x, y: at.y + 1 });
  // J = [[a, b], [c, d]]: columns are the mm steps for one pixel in x and in y.
  const a = px.x - p0.x, b = py.x - p0.x, c = px.y - p0.y, d = py.y - p0.y;
  // J^-T is proportional to [[d, -c], [-b, a]]; the scale doesn't change a direction.
  return angleFromHistogram(edge.hist, (n) => ({ x: d * n.x - c * n.y, y: -b * n.x + a * n.y })).deg;
}

/** A case further than this from the pallet's edge is taken to be something in the background. */
const OFF_PALLET_MM = 150;

/**
 * Compare the cases in a top-down layer photo with the planned slots of `layer`.
 * Needs markers 0-3, one on each pallet corner (see palletCorners).
 */
export function analyzeLayer(
  cases: readonly SeenCase[],
  markers: readonly SeenMarker[],
  layer: LayerPattern,
  pallet: PalletSize,
  photo: { width: number; height: number },
): LayerOutcome {
  const byId = [0, 1, 2, 3].map((id) => markers.find((m) => m.id === id));
  const missing = byId.flatMap((m, id) => (m ? [] : [id]));
  if (missing.length) {
    return { ok: false, reason: `Marker${missing.length > 1 ? "s" : ""} ${missing.join(", ")} not found: all four corner markers (0-3) must be in view to check the layer.` };
  }
  const centres = byId.map((m) => quadCentre(m!.corners));
  if (!inOrder(centres)) {
    return { ok: false, reason: "The corner markers aren't in order around the pallet. Going clockwise seen from above: 0, 1, 2, 3." };
  }
  const toMm = solveHomography(centres, palletCorners(pallet));
  const toPx = toMm && invertHomography(toMm);
  if (!toMm || !toPx) return { ok: false, reason: "The corner markers are too close to a straight line to map the pallet." };

  const placed = cases.map((c): PlacedCase | null => {
    if (c.outline.points.length < 3) return null;
    const mm = c.outline.points.map((p) => project(toMm, p));
    const lineDeg = c.edge && trustedEdgeDeg(c) !== null ? edgeDegOnPallet(c.edge, centroid(c.outline.points), toMm) : null;
    const deg = checkedDeg(lineDeg, mm, c);
    const rect = deg === null ? minAreaRect(mm) : rectAtAngle(mm, deg);
    if (!rect) return null;
    const axis = longAxisDeg(rect);
    const t = (axis * Math.PI) / 180, half = Math.max(rect.width, rect.height) * 0.4;
    const along = (k: number) => project(toPx, { x: rect.center.x + k * half * Math.cos(t), y: rect.center.y + k * half * Math.sin(t) });
    return {
      centerMm: rect.center,
      lengthMm: Math.max(rect.width, rect.height),
      widthMm: Math.min(rect.width, rect.height),
      axisDeg: axis,
      cornersPx: rect.corners.map((p) => project(toPx, p)),
      axisPx: [along(-1), along(1)],
    };
  });
  const onPallet = (p: PlacedCase) =>
    p.centerMm.x > -OFF_PALLET_MM && p.centerMm.y > -OFF_PALLET_MM && p.centerMm.x < pallet.lengthMm + OFF_PALLET_MM && p.centerMm.y < pallet.widthMm + OFF_PALLET_MM;

  // Pair slots with cases nearest-first. A case must sit within half a case-width of its slot's
  // centre: neighbouring slots are a whole case-width apart, so it can't be claimed by the wrong one.
  const pairs: { slot: number; c: number; dist: number }[] = [];
  layer.slots.forEach((s, slot) => {
    const sc = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
    placed.forEach((p, c) => {
      if (!p || !onPallet(p)) return;
      const dist = Math.hypot(p.centerMm.x - sc.x, p.centerMm.y - sc.y);
      if (dist <= Math.min(s.w, s.h) / 2) pairs.push({ slot, c, dist });
    });
  });
  pairs.sort((a, b) => a.dist - b.dist);
  const caseFor = new Array<number>(layer.slots.length).fill(-1);
  const used = new Set<number>();
  for (const { slot, c } of pairs) {
    if (caseFor[slot] >= 0 || used.has(c)) continue;
    caseFor[slot] = c;
    used.add(c);
  }

  const measurements: SlotMeasurement[] = layer.slots.map((s, i) => {
    const c = caseFor[i];
    const p = c >= 0 ? placed[c] : null;
    if (!p) return { slot: i + 1, present: false, dxMm: 0, dyMm: 0, rotationDeg: 0, caseId: null };
    const plannedAxis = s.w >= s.h ? 0 : 90;
    return {
      slot: i + 1,
      present: true,
      dxMm: p.centerMm.x - (s.x + s.w / 2),
      dyMm: p.centerMm.y - (s.y + s.h / 2),
      rotationDeg: foldHalfTurn(p.axisDeg - plannedAxis),
      caseId: null,
    };
  });

  const findings = judgeLayer(measurements, layer, pallet).map((f): Finding => {
    const c = f.slot ? caseFor[f.slot - 1] : -1;
    if (c < 0) return f;
    const [x1, y1, x2, y2] = cases[c].box;
    return { ...f, area: { x: x1 / photo.width, y: y1 / photo.height, w: (x2 - x1) / photo.width, h: (y2 - y1) / photo.height } };
  });

  const slots: SlotResult[] = measurements.map((m, i) => ({
    ...m,
    caseIndex: caseFor[i],
    verdict: worst(findings.filter((f) => f.slot === m.slot).map((f) => f.verdict)),
    plannedPx: rectCorners(layer.slots[i]).map((p) => project(toPx, p)),
  }));
  const extra = placed.flatMap((p, c) => (p && onPallet(p) && !used.has(c) ? [c] : []));
  return { ok: true, layer: { slots, findings, verdict: worst(findings.map((f) => f.verdict)), placed, extra } };
}

/** Angle folded into (-45, 45]: a rectangle looks the same turned by a quarter turn. */
export function foldQuarterTurn(deg: number): number {
  let a = deg % 90;
  if (a <= -45) a += 90;
  if (a > 45) a -= 90;
  return a;
}

export interface RelativeAngles {
  /** The angle most cases share, in the photo, folded into (-45, 45]. */
  commonDeg: number;
  /** Per case: degrees off the common angle, or null when its outline isn't a clean rectangle. */
  offDeg: (number | null)[];
  verdicts: (Verdict | null)[];
  /** How many cases were compared. */
  compared: number;
}

export interface RelativeCase {
  outline: { points: readonly Point[]; areaPx: number };
  edge?: EdgeAngle | null;
  faces?: FaceSplit | null;
  frontEdge?: EdgeAngle | null;
  /** Model confidence; cases under MIN_ALIGN_SCORE are left out. */
  score?: number;
}

/**
 * The angle of the case's front face in the photo, used both to compare it with its neighbours and
 * to draw it. Null when the outline isn't a clean rectangle and no front face was found.
 */
export function frontDeg(c: RelativeCase): number | null {
  // With its faces found, a case's front face is compared even if it shows a side face too.
  const front = c.faces ? trustedEdgeDeg({ edge: c.frontEdge }) : null;
  if (front === null && outlineFill(c.outline) < MIN_FILL) return null;
  return checkedDeg(front ?? trustedEdgeDeg(c), c.outline.points, c) ?? minAreaRect(c.outline.points)?.angleDeg ?? null;
}

/** Fewer cases than this and there is no "usual" angle to compare against. */
export const MIN_RELATIVE_CASES = 3;

/**
 * Each case's angle in the photo against the angle most of them share. Compared: the front face
 * of cases whose faces were found (faces.ts), and otherwise cases whose outline is a clean
 * rectangle (see MIN_FILL): a box seen corner-on has no single edge angle.
 * Null when fewer than MIN_RELATIVE_CASES qualify.
 */
export function relativeAngles(cases: readonly RelativeCase[]): RelativeAngles | null {
  const angles = cases.map((c) => {
    if ((c.score ?? 1) < MIN_ALIGN_SCORE) return null;
    const deg = frontDeg(c);
    return deg === null ? null : foldQuarterTurn(deg);
  });
  const valid = angles.filter((a): a is number => a !== null);
  if (valid.length < MIN_RELATIVE_CASES) return null;
  // Mean on a circle with a 90° period (so 44° and -44° are 2° apart), then the median offset
  // from it, so one badly turned case doesn't pull the reference towards itself.
  const t = (a: number) => (a * 4 * Math.PI) / 180;
  const mean = (Math.atan2(valid.reduce((s, a) => s + Math.sin(t(a)), 0), valid.reduce((s, a) => s + Math.cos(t(a)), 0)) * 45) / Math.PI;
  const offs = valid.map((a) => foldQuarterTurn(a - mean)).toSorted((a, b) => a - b);
  const mid = offs.length >> 1;
  const median = offs.length % 2 ? offs[mid] : (offs[mid - 1] + offs[mid]) / 2;
  const commonDeg = foldQuarterTurn(mean + median);
  const offDeg = angles.map((a) => (a === null ? null : foldQuarterTurn(a - commonDeg)));
  const lim = LIMITS.slotRotationDeg;
  const verdicts = offDeg.map((o): Verdict | null => (o === null ? null : Math.abs(o) > lim.fail ? "fail" : Math.abs(o) > lim.review ? "review" : "pass"));
  return { commonDeg, offDeg, verdicts, compared: valid.length };
}
