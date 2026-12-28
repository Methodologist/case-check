/**
 * Checking one photo, here in the browser: the models and OpenCV, then how the cases sit and whether
 * they look damaged. The camera page runs it on every new photo; re-checking a saved one runs the same.
 */
import { caseFor, cleanText, finderShapeFor, fullOutline, labelled, MAX_CODES, notReadShapes, quadCentre, roundQuad, sameLabel, type SeenCode, type UnreadCode } from "@/lib/checks/codes";
import { LIMITS, overLimit } from "@/lib/results/judge";
import { layerPattern, PATTERNS } from "@/lib/results/patterns";
import type { CheckKind, Finding, Verdict } from "@/lib/results/types";
import type { Point } from "@/lib/scale";
import type { SeenMarker } from "@/lib/vision/aim";
import { detectCartons, type CartonResult } from "@/lib/vision/carton-model";
import type { Box } from "@/lib/vision/carton-seg";
import { readCodes, type ReadCode } from "@/lib/vision/codes-client";
import { analyzeImage, type CodeShape } from "@/lib/vision/cv-client";
import { FACE_GAP, faceAlignment, MIN_FACE_PX, topsOnly } from "@/lib/vision/faces";
import { analyzeLayer, caseRect, frontDeg, MIN_RELATIVE_CASES, relativeAngles, trustedEdgeDeg } from "@/lib/vision/layer";
import { caseAt, centroid, inputPixelPx, measureCase, MIN_FILL, minAreaRect, rectAtAngle, touchesEdge, type CaseMeasurement, type RotatedRect } from "@/lib/vision/measure";
import { frontRect } from "@/lib/vision/case-shape";
import { withoutLabels } from "@/lib/vision/labels";
import { fitOutline } from "@/lib/vision/outline-fit";
import { gridPositions, readingOrder } from "@/lib/vision/reading-order";
import { seamBetween } from "@/lib/vision/seam";
import { applyStackGrid, type IgnoredReason } from "@/lib/vision/stack-grid";
import { checkDamage } from "./damage-check";

/** The stacking pattern layer photos are checked against. */
export const PATTERN = PATTERNS["interlocked-10"];

/** Photos are analysed for markers at up to this size (longer side): more pixels, more precise corners. */
const PHOTO_CV_SIDE = 1920;

export interface PhotoCheck {
  result: CartonResult;
  markers: SeenMarker[];
  sharpness: number | null;
  /** Index into result.cartons of the measured case (the one the marker is on), or -1. */
  measured: number;
  measurement: CaseMeasurement | null;
  markerMm: number;
  /** Why there is no measurement, or a caution about it. */
  note: string | null;
  /** How the cases are placed and turned: against the pallet plan, or against each other. */
  orientation: Orientation | null;
  /** Why the orientation check didn't run, or only partly ran. */
  orientationNote: string | null;
  /** Outlines left out because they aren't part of the load (stack photos): drawn grey, never judged. */
  ignored: { box: Box; reason: IgnoredReason }[];
  /** The second check on each case: does it look damaged. */
  damage: DamageCheck | null;
  /** Why the damage check didn't run. */
  damageNote: string | null;
  /**
   * What each case is called, by index into result.cartons: "2-3" in a layer photo (layer 2, grid
   * position 3, counted from the back left), "3" in other photos. Missing on checks made before
   * cases had codes, which are numbered 1, 2, 3 in photo order.
   */
  names?: string[];
  /** Cases outlined in two pieces and joined (indexes into result.cartons): not judged for damage. */
  joined?: number[];
  /** Barcodes and QR codes read off the photo, each with the case it's on; null when the reader failed. A list only. */
  codes?: SeenCode[] | null;
  /** Why the codes weren't read. */
  codesNote?: string | null;
  /** Barcodes and QR codes OpenCV's finder saw where nothing was read: labels there but unreadable. */
  codesUnread?: UnreadCode[];
}

export interface DamageCheck {
  /** null when no case was big enough in the photo to check. */
  verdict: Verdict | null;
  summary: string;
  findings: Finding[];
  /** Per case (index into result.cartons): its verdict, or null if it wasn't checked (too small, or cut off). */
  cases: (Verdict | null)[];
}

/** One case highlighted on the photo. */
export interface CaseMark {
  index: number;
  /** Its rectangle's corners in photo pixels (in a layer check, worked out on the pallet). */
  corners: Point[];
  /** A line along its long side, in photo pixels. */
  axis: [Point, Point];
  center: Point;
  verdict: Verdict;
  /** Label for the photo, e.g. "Slot 7: turned 9.0°". */
  text: string;
  /** The crease between its front and side faces, if two show (photo pixels). */
  crease?: [Point, Point];
}

/** A gap between two neighbouring fronts, or a flared case's side face: drawn as a shaded bar. */
export interface GapMark {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** The gap's own shape, when it was followed from top to bottom (a wedge rather than a bar). */
  corners?: Point[];
  verdict: Verdict;
  text: string;
}

export interface Orientation {
  /** "layer": compared with the planned slots. "relative": compared with the other cases. */
  basis: "layer" | "relative";
  verdict: Verdict;
  summary: string;
  findings: Finding[];
  marks: CaseMark[];
  /** Planned slots drawn on the photo (layer checks only). */
  planned: { slot: number; corners: Point[]; present: boolean; verdict: Verdict }[];
  /** Gaps between neighbouring fronts that are out of line (side and stack photos). */
  gaps: GapMark[];
}

/** Model result + markers -> the measurement of the case the marker lies on (case photos only). */
function buildCheck(
  kind: CheckKind,
  result: CartonResult,
  markers: SeenMarker[],
  sharpness: number | null,
  markerMm: number,
  cvError: string | null,
  layerNo: number,
  savedNames?: SavedNames,
): PhotoCheck {
  // Layer photos show only tops: each case is checked and drawn whole (layerTops).
  if (kind === "layer") result = layerTops(result);
  // Stack photos: fit the load's grid first, so the pallet or floor isn't judged as a case and a
  // case the model outlined in two pieces is checked as one.
  const grid = kind === "pallet" ? applyStackGrid(result) : null;
  if (grid) result = grid.result;
  // Cases in reading order (back row first, left to right), not the model's own order.
  const order = readingOrder(result.cartons.map((c) => c.box));
  const moved = new Map(order.map((from, to) => [from, to]));
  const cartons = result.cartons;
  result = { ...result, cartons: order.map((i) => cartons[i]) };
  const joinedCases = (grid?.joined ?? []).map((i) => moved.get(i)!);
  // A layer's cases are coded by layer and grid position ("2-3"), so the same spot has the same
  // code on every layer, and a case the model missed leaves its number out instead of shifting the
  // rest. The code is saved with the photo and every view shows it as saved.
  const positions = gridPositions(result.cartons.map((c) => c.box));
  // A photo checked again keeps the names it was saved with, matched by where each case is.
  const names = savedNames?.(result) ?? result.cartons.map((_, i) => (kind === "layer" ? `${layerNo}-${positions[i]}` : String(i + 1)));
  const name = (i: number) => names[i];
  const { orientation, orientationNote } = checkOrientation(kind, result, markers, cvError, layerNo, name);
  if (grid && orientation) {
    const joined = new Set(joinedCases);
    orientation.marks = orientation.marks.map((m) => (joined.has(m.index) ? { ...m, text: `${m.text} joined` } : m));
    orientation.summary += gridNote(grid.ignored.map((g) => g.reason), joinedCases.map(name));
  }
  const ignored = grid?.ignored ?? [];
  const { damage, damageNote } = checkDamage(result, orientation, joinedCases, name);
  const base = {
    result,
    markers,
    sharpness,
    markerMm,
    measured: -1,
    measurement: null,
    orientation,
    orientationNote,
    ignored,
    damage,
    damageNote,
    names,
    joined: joinedCases,
  };
  if (kind !== "case") return { ...base, note: null };
  if (cvError) return { ...base, note: `Marker check unavailable (${cvError}), so the size can't be measured.` };
  const marker = markers.find((m) => m.id === 0) ?? markers[0];
  if (!marker) return { ...base, note: "No marker found: lay marker 0 flat on the case top to measure its size." };
  const measured = caseAt(result.cartons.map((c) => c.box), centroid(marker.corners));
  if (measured < 0) return { ...base, note: "The marker isn't on a case the model found, so nothing was measured." };
  const c = result.cartons[measured];
  const n = name(measured);
  // Guards: a wrong size is worse than none, so say why instead of guessing.
  if (touchesEdge(c.box, result.width, result.height, 2 * inputPixelPx(result.letterbox))) {
    return { ...base, measured, note: `Case ${n} runs off the edge of the photo, so it wasn't measured. Step back so its whole top is in view.` };
  }
  const measurement = measureCase(c.outline, result.letterbox, marker.corners, markerMm);
  if (!measurement) return { ...base, measured, note: `Case ${n}'s outline is too small to measure.` };
  if (measurement.fill < MIN_FILL) {
    return {
      ...base,
      measured,
      note: `Case ${n}'s outline isn't a flat rectangle (it fills ${Math.round(measurement.fill * 100)}% of one), so it wasn't measured. This happens when a side is in view as well as the top, or part of the case is hidden. Take the photo straight down onto the top.`,
    };
  }
  const note =
    measurement.skew > 1.1
      ? `The marker looks tilted (${measurement.skew.toFixed(2)}): the photo wasn't straight down, so the size may be off by several percent.`
      : null;
  return { ...base, measured, measurement, note };
}

/** What the grid left out or joined, for the summary: "" when it changed nothing. */
function gridNote(ignored: IgnoredReason[], joined: string[]): string {
  const below = ignored.filter((r) => r === "below").length;
  const above = ignored.length - below;
  const parts = [
    below ? `${plural(below, "outline")} below the load left out (pallet or floor)` : "",
    above ? `${plural(above, "outline")} not resting on the load left out` : "",
    joined.length === 1 ? `case ${joined[0]} joined from two outlines` : joined.length ? `cases ${joined.join(", ")} each joined from two outlines` : "",
  ].filter(Boolean);
  return parts.length ? `. ${parts.join("; ")}` : "";
}

/**
 * Corners and long-side line of a case in the photo: the corners hug the outline's edge (for
 * drawing), the line follows the rectangle.
 */
function shapeOf(rect: RotatedRect, points: readonly Point[]): Pick<CaseMark, "corners" | "axis" | "center"> {
  const t = ((rect.width >= rect.height ? rect.angleDeg : rect.angleDeg + 90) * Math.PI) / 180;
  const half = Math.max(rect.width, rect.height) * 0.4;
  const along = (k: number): Point => ({ x: rect.center.x + k * half * Math.cos(t), y: rect.center.y + k * half * Math.sin(t) });
  return { corners: fitOutline(points, rect), axis: [along(-1), along(1)], center: rect.center };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function slotProblem(f: Finding): string {
  // "Slot 7: case turned 9.0° (limit 4°)" -> "turned 9.0°": the photo label stays short.
  const m = f.detail.replace(/^Slot \d+: (case )?/, "").replace(/ \(limit.*\)$/, "");
  return f.code === "case_shifted" ? m.replace(" from its planned spot", " off") : m;
}

/**
 * Orientation: in a layer photo with the corner markers, each case against its planned slot;
 * otherwise each case against the others in the photo.
 */
function checkOrientation(
  kind: CheckKind,
  result: CartonResult,
  markers: SeenMarker[],
  cvError: string | null,
  layerNo: number,
  name: (i: number) => string,
): { orientation: Orientation | null; orientationNote: string | null } {
  let layerNote: string | null = null;

  if (kind === "layer") {
    const layer = layerPattern(PATTERN, layerNo);
    const out = cvError
      ? ({ ok: false, reason: `Marker check unavailable (${cvError}).` } as const)
      : analyzeLayer(result.cartons, markers, layer, PATTERN.pallet, result);
    if (out.ok) {
      const { slots, findings, verdict, extra, placed } = out.layer;
      const shape = (i: number) => {
        const p = placed[i]!;
        return { corners: p.cornersPx, axis: p.axisPx, center: centroid(p.cornersPx) };
      };
      const marks: CaseMark[] = [];
      for (const s of slots) {
        if (s.caseIndex < 0 || !placed[s.caseIndex]) continue;
        const problems = findings.filter((f) => f.slot === s.slot).map(slotProblem);
        marks.push({
          index: s.caseIndex,
          ...shape(s.caseIndex),
          verdict: s.verdict,
          text: problems.length ? `Slot ${s.slot}: ${problems.join(", ")}` : `Slot ${s.slot}`,
        });
      }
      for (const i of extra) marks.push({ index: i, ...shape(i), verdict: "review", text: "Not in a planned slot" });
      const filled = slots.filter((s) => s.present).length;
      const bad = new Set(findings.map((f) => f.slot)).size;
      const summary =
        `Layer ${layerNo} (${PATTERN.name}, ${layer.name}): ${filled} of ${slots.length} slots filled` +
        (bad ? `, ${plural(bad, "slot")} to look at` : ", every case where planned and square to the pallet") +
        (extra.length ? `; ${plural(extra.length, "case")} not in any slot` : "");
      return {
        orientation: {
          basis: "layer",
          verdict: extra.length && verdict === "pass" ? "review" : verdict,
          summary,
          findings,
          marks,
          planned: slots.map((s) => ({ slot: s.slot, corners: s.plannedPx, present: s.present, verdict: s.verdict })),
          gaps: [],
        },
        orientationNote: null,
      };
    }
    layerNote = `${out.reason} Cases compared with each other instead.`;
  }

  if (result.cartons.length < 2) return { orientation: null, orientationNote: layerNote };

  // 1. Faces: neighbouring fronts in a row should touch, with no side face showing between them. From
  // above (a layer compared case to case), only the tops show: buildCheck took them whole (layerTops).
  const faces = faceAlignment(result.cartons, result.width, (a, b) => seamBetween(result, a, b));
  // 2. Tilt: each front face (or clean outline) against the angle most cases share.
  const rel = result.cartons.length >= MIN_RELATIVE_CASES ? relativeAngles(result.cartons) : null;

  const lim = LIMITS.slotRotationDeg;
  const findings: Finding[] = [];
  const caseVerdicts: Verdict[][] = result.cartons.map(() => []);
  const caseNotes: string[][] = result.cartons.map(() => []);
  const checked = new Set<number>();
  const outOfLine = new Set<number>();

  const gaps: GapMark[] = [];
  for (const g of faces.gaps) {
    checked.add(g.a).add(g.b);
    caseVerdicts[g.a].push(g.verdict);
    caseVerdicts[g.b].push(g.verdict);
    if (g.verdict === "pass") continue;
    const pct = (v: number) => Math.round(v * 100);
    const at = g.verdict === "fail" ? FACE_GAP.fail : FACE_GAP.review;
    findings.push({
      code: "case_shifted",
      verdict: g.verdict,
      share: Math.round(g.share * 1000) / 1000,
      detail: g.covered
        ? `Cases ${name(g.a)} and ${name(g.b)}: their outlines are ${shortPct(g.share)}% of a case width apart, but nothing between them is darker than the cases ` +
          `(tape or a label over the seam?), so the gap can't be measured: check it by eye`
        : `Cases ${name(g.a)} and ${name(g.b)} aren't flush: ${overLimit(g.share * 100, pct(at))}% of a case width between their fronts` +
          (g.seam ? ` at the ${g.seam.widest}, ${shortPct(g.seam.middleShare)}% halfway up` : "") +
          `${g.sideShowing ? ", with a side face showing" : ""} (limit ${pct(at)}%)`,
    });
    outOfLine.add(g.a).add(g.b); // the bar between them says what is wrong; the cases show red
    gaps.push({ x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1, corners: g.seam?.corners, verdict: g.verdict, text: g.covered ? "seam covered?" : `${shortPct(g.share)}% gap` });
  }

  for (const f of faces.flares) {
    checked.add(f.index);
    caseVerdicts[f.index].push(f.verdict);
    if (f.verdict === "pass") continue;
    const pct = (v: number) => Math.round(v * 100);
    const at = f.verdict === "fail" ? FACE_GAP.fail : FACE_GAP.review;
    findings.push({
      code: "case_rotated",
      verdict: f.verdict,
      detail:
        `Case ${name(f.index)} flares out: its outer ${f.side} side shows (${overLimit(f.share * 100, pct(at))}% of its front's width, ` +
        `limit ${pct(at)}%), so it is turned and the gap is behind it`,
    });
    outOfLine.add(f.index);
    gaps.push({ x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y1, verdict: f.verdict, text: `side ${shortPct(f.share)}%` });
  }

  rel?.offDeg.forEach((off, i) => {
    const v = rel.verdicts[i];
    if (off === null || v === null) return;
    checked.add(i);
    caseVerdicts[i].push(v);
    if (v === "pass") return;
    const at = v === "fail" ? lim.fail : lim.review;
    findings.push({
      code: "case_rotated",
      verdict: v,
      detail: `Case ${name(i)}'s front sits ${overLimit(Math.abs(off), at, 1)}° off the others (limit ${at}°)`,
    });
    outOfLine.add(i);
    caseNotes[i].push(`${Math.abs(off).toFixed(1)}°`);
  });

  const marks: CaseMark[] = [];
  result.cartons.forEach((c, i) => {
    if (!checked.has(i)) return;
    const front = frontRect(c);
    if (!front) return;
    const v = worst(caseVerdicts[i]);
    const crease = c.faces?.crease ?? null;
    marks.push({
      index: i,
      ...shapeOf(front.rect, front.points),
      verdict: v,
      text: caseNotes[i].length ? `${name(i)}: ${caseNotes[i].join(", ")}` : name(i),
      crease: crease === null ? undefined : [{ x: crease, y: c.box[1] }, { x: crease, y: c.box[3] }],
    });
  });

  // A case no check could look at is never a pass: say so and ask for a look. Nor is one too small
  // in the photo for its gaps to be measured, even if its tilt was checked.
  const unchecked = result.cartons.length - checked.size;
  const tooSmall = result.cartons.filter((c) => (c.box[2] - c.box[0]) * result.letterbox.scale < MIN_FACE_PX).length;
  let verdict = worst(findings.map((f) => f.verdict));
  if ((unchecked || faces.unclear.length || tooSmall) && verdict === "pass") verdict = "review";
  const pairs = faces.gaps.length;
  const summary =
    `Alignment: ${plural(pairs, "gap")} between fronts` +
    (rel ? ` and ${plural(rel.compared, "front")} for tilt` : "") +
    (findings.length ? `; ${plural(outOfLine.size, "case")} out of line` : "; all flush and square") +
    (unchecked ? `. ${plural(unchecked, "case")} not checked: look at ${unchecked === 1 ? "it" : "them"}` : "") +
    (tooSmall ? `. ${plural(tooSmall, "case")} too small to measure gaps: move closer` : "") +
    (faces.unclear.length
      ? `. End case${faces.unclear.length === 1 ? "" : "s"} ${faces.unclear.map(name).join(", ")} may show a side seen at an angle: photograph from in front`
      : "");
  return { orientation: { basis: "relative", verdict, summary, findings, marks, planned: [], gaps }, orientationNote: layerNote };
}

/** A share as a percentage for a photo label: one decimal under 10%, so 4.3% doesn't read as 4%. */
const shortPct = (share: number) => (share < 0.1 ? (share * 100).toFixed(1) : String(Math.round(share * 100)));

const worst = (vs: readonly Verdict[]): Verdict => (vs.includes("fail") ? "fail" : vs.includes("review") ? "review" : "pass");

/**
 * For a saved photo checked again: each case's saved name, in the cases' order (reading order), worked out
 * from where they are; null when they can't all be matched (the photo's own names are used then).
 */
export type SavedNames = (result: CartonResult) => string[] | null;

/** Runs every check on one photo. Throws when the carton model can't run; OpenCV failing only leaves out the markers. */
export async function checkPhoto(
  blob: Blob,
  { kind, markerMm, layer, savedNames }: { kind: CheckKind; markerMm: number; layer: number; savedNames?: SavedNames },
): Promise<PhotoCheck> {
  // from-image: turn phone photos upright using their EXIF orientation, as the <img> does.
  // One copy each for the model, OpenCV and the code reader: each worker takes (and closes) its own.
  const [forModel, forCv, forCodes] = await Promise.all([
    createImageBitmap(blob, { imageOrientation: "from-image" }),
    createImageBitmap(blob, { imageOrientation: "from-image" }),
    createImageBitmap(blob, { imageOrientation: "from-image" }),
  ]);
  const failed = (e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) });
  const [result, cv, read] = await Promise.all([
    detectCartons(forModel),
    analyzeImage(forCv, PHOTO_CV_SIDE, true).then((r) => ({ ok: true as const, r }), failed),
    readCodes(forCodes).then((r) => ({ ok: true as const, r }), failed),
  ]);
  // The finder's corners are in the photo's pixels: as shares of it, like the codes read.
  const shapes = cv.ok && cv.r.width && cv.r.height ? (cv.r.codeShapes ?? []).map((sh) => shapeShare(sh, cv.r.width, cv.r.height)) : [];
  // Labels found, read or not, are left out when the cases' edges, faces and angles are measured: their
  // sharp edges would otherwise pass for the case's own (see lib/vision/labels.ts). With no code read, the cases
  // are taken as unlabelled, so the finder's shapes (stretch wrap, tape) are measured over like the rest.
  const readCorners = read.ok ? read.r.map((c) => roundQuad(c.corners)) : [];
  // A finder's shape on a 2-D code read is left out: the code's corners already cover it, and beside other QR codes
  // the shape can be two codes joined, which would hide parts of the cases' edges.
  const wholeRead = read.ok ? read.r.filter((c) => fullOutline(c.format)).map((c) => roundQuad(c.corners)) : [];
  const finderLabels = labelled(readCorners)
    ? shapes
        .filter((sh) => sh.corners.length === 4)
        .map((sh) => roundQuad(sh.corners))
        .filter((q) => !wholeRead.some((r) => sameLabel(r, q)))
    : [];
  const labels = [...readCorners, ...finderLabels];
  const cases = withoutLabels(result, labels);
  const check = cv.ok
    ? buildCheck(kind, cases, cv.r.markers, cv.r.sharpness, markerMm, null, layer, savedNames)
    : buildCheck(kind, cases, [], null, markerMm, cv.message, layer, savedNames);
  if (!read.ok) return { ...check, codes: null, codesNote: `Barcodes and QR codes couldn't be read (${read.message}).`, codesUnread: [] };
  return { ...check, ...codesOnCases(read.r, shapes, check), codesNote: null };
}

/**
 * A layer photo's cases as tops only. Seen from above no side face shows, so a "crease" the face
 * split found is tape or print across the top (its bright edge reads as one), never the edge of a
 * second face. Left in, it cut the drawn box, the tilt and the slot fit off at the tape: each case is
 * taken whole, its angle from the whole outline.
 */
export function layerTops(result: CartonResult): CartonResult {
  return { ...result, cartons: topsOnly(result.cartons).map((c) => ({ ...c, frontEdge: c.edge })) };
}

const shapeShare = (sh: CodeShape, w: number, h: number) => ({ kind: sh.kind, corners: sh.corners.map((p) => ({ x: p.x / w, y: p.y / h })) });

/**
 * Each code read, with the name of the case it's printed on, and the finder's shapes where nothing was read
 * (the outlines as checked, so names match the photo's). All positions as shares of the photo.
 */
export function codesOnCases(
  read: readonly ReadCode[],
  shapes: readonly { kind: CodeShape["kind"]; corners: { x: number; y: number }[] }[],
  { result, names }: Pick<PhotoCheck, "result" | "names">,
): { codes: SeenCode[]; codesUnread: UnreadCode[] } {
  const { width, height } = result;
  const boxes = result.cartons.map((c) => [c.box[0] / width, c.box[1] / height, c.box[2] / width, c.box[3] / height] as const);
  const caseAt = (at: { x: number; y: number }) => {
    const i = width && height ? caseFor(at, boxes) : -1;
    return i < 0 ? null : (names?.[i] ?? String(i + 1));
  };
  const seen = shapes.filter((sh) => sh.corners.length === 4).map((sh) => ({ kind: sh.kind, quad: roundQuad(sh.corners) }));
  const readQuads = read.slice(0, MAX_CODES).map((c) => roundQuad(c.corners));
  // A barcode is outlined where the finder saw the label when it did (the whole label, not the reader's line
  // across it); a 2-D code where the reader found it, which is already the whole code (fullOutline).
  const codes = read.slice(0, MAX_CODES).map((c, i) => ({
    format: c.format.slice(0, 40),
    text: cleanText(c.text),
    case: caseAt(c.at),
    quad: (fullOutline(c.format) ? undefined : finderShapeFor(readQuads[i], seen)?.quad) ?? readQuads[i],
  }));
  // Nothing read: the cases are taken as unlabelled, so no shape is called an unreadable label.
  const codesUnread = labelled(codes)
    ? notReadShapes(seen, readQuads)
        .slice(0, MAX_CODES)
        .map((sh) => ({ ...sh, case: caseAt(quadCentre(sh.quad)) }))
    : [];
  return { codes, codesUnread };
}
