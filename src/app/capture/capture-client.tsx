"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { LIMITS, overLimit } from "@/lib/results/judge";
import { layerPattern, PATTERNS } from "@/lib/results/patterns";
import type { CheckKind, Finding, Verdict } from "@/lib/results/types";
import type { Point } from "@/lib/scale";
import {
  assessAim,
  FIXED_CAMERA_START,
  STILL_CAMERA_START,
  stepAutoCapture,
  stepFixedCamera,
  stepStillCamera,
  stillCameraStatus,
  type AutoCaptureState,
  type FixedCameraState,
  type SeenMarker,
  type StillCameraState,
} from "@/lib/vision/aim";
import { signalOf } from "@/lib/records/export";
import { detectCartons, loadCartonModel, ModelMissingError, type CartonResult } from "@/lib/vision/carton-model";
import type { Box } from "@/lib/vision/carton-seg";
import { analyzeImage, preloadOpenCv } from "@/lib/vision/cv-client";
import { DEFAULT_MARKER_MM } from "@/lib/vision/markers";
import { FACE_GAP, faceAlignment, MIN_FACE_PX } from "@/lib/vision/faces";
import { applyStackGrid, type IgnoredReason } from "@/lib/vision/stack-grid";
import { analyzeLayer, caseRect, MIN_RELATIVE_CASES, relativeAngles } from "@/lib/vision/layer";
import { fitOutline } from "@/lib/vision/outline-fit";
import { caseAt, centroid, inputPixelPx, measureCase, MIN_FILL, touchesEdge, type CaseMeasurement, type RotatedRect } from "@/lib/vision/measure";
import { AimChecklist, AimOverlay } from "./aim-overlay";
import { CartonOverlay } from "./carton-overlay";
import { checkDamage } from "./damage-check";
import { PalletPicker } from "./pallet-picker";
import type { LinePallet } from "@/lib/records/types";
import { canvasJpeg, overallVerdict, shrinkJpeg, toSavedInput } from "./save";
import { useAimAssist } from "./use-aim-assist";
import { SAVED_PHOTO_SIDE } from "@/lib/checks/saved";
import { CheckBadge } from "@/components/verdict";

const MODES: { kind: CheckKind; label: string; hint: string }[] = [
  { kind: "case", label: "One case", hint: "Top of the case, straight down, with marker 0 lying flat on it." },
  {
    kind: "layer",
    label: "A layer",
    hint: "Straight down from above, with corner markers 0-3 in view (clockwise from the top-left, at the height of the layer's top).",
  },
  { kind: "pallet", label: "Finished pallet", hint: "One side at a time, the whole stack in frame." },
];

/** The stacking pattern layer photos are checked against. */
const PATTERN = PATTERNS["interlocked-10"];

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

type CheckState = { status: "checking" } | { status: "done"; check: PhotoCheck } | { status: "error"; message: string };

interface Shot {
  id: number;
  kind: CheckKind;
  url: string;
  width: number;
  height: number;
  takenAt: string;
  auto: boolean;
  check: CheckState;
  /** Layer number, for layer photos. */
  layer: number | null;
  /** The photo file, kept so it can be saved. */
  blob: Blob;
  save: SaveState;
  /** The pallet picked when the photo was taken, if any. */
  palletId: string | null;
  /** Taken unattended (fixed camera or once movement stops) while signed in: saved as soon as it's checked and drawn. */
  autoSave: boolean;
}

/** An unattended camera: keep only this many photos on the page so memory stays flat. */
const FIXED_KEEP = 20;

/**
 * When the photo is taken. "auto": every few seconds while lined up. "still": once movement has
 * stopped and the view is lined up, then not again until something moves. "fixed": one per case
 * as it arrives. "still" and "fixed" run unattended: photos save straight away when signed in.
 */
type CaptureMode = "manual" | "auto" | "still" | "fixed";
const CAPTURE_MODES: { value: CaptureMode; label: string }[] = [
  { value: "manual", label: "When I press the button" },
  { value: "auto", label: "Automatically, every few seconds while lined up" },
  { value: "still", label: "Once movement stops and it is lined up for 1 second" },
  { value: "fixed", label: "Fixed camera: one per case as it arrives" },
];

type SaveState = { status: "idle" } | { status: "saving" } | { status: "saved"; id: string } | { status: "error"; message: string };

/** Whether this browser can save checks: the server has a backend and photo storage, and we're signed in. */
type SessionState = { backend: boolean; signedIn: boolean } | null;

type ModelState = "loading" | "ready" | "missing" | "error";
/** Known once the first photo is checked: the damage model loads alongside the carton model. */
type DamageModelState = "unknown" | "ready" | "missing" | "error";

function checkError(e: unknown): string {
  if (e instanceof ModelMissingError) return e.message;
  return e instanceof Error ? `The check failed: ${e.message}` : "The check failed.";
}

type CameraState = { status: "off" } | { status: "starting" } | { status: "on" } | { status: "error"; message: string };

function describeError(e: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return "The live camera only works on a secure (https) page. Use the button below to take a photo with the camera app instead.";
  }
  if (e instanceof DOMException) {
    if (e.name === "NotAllowedError") return "Camera permission was refused. Allow it in the browser's site settings and try again.";
    if (e.name === "NotFoundError") return "No camera was found on this device.";
    if (e.name === "NotReadableError") return "The camera is in use by another app.";
  }
  return "The camera could not be started.";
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
): PhotoCheck {
  // Stack photos: fit the load's grid first, so the pallet or floor isn't judged as a case and a
  // case the model outlined in two pieces is checked as one.
  const grid = kind === "pallet" ? applyStackGrid(result) : null;
  if (grid) result = grid.result;
  const { orientation, orientationNote } = checkOrientation(kind, result, markers, cvError, layerNo);
  if (grid && orientation) {
    const joined = new Set(grid.joined);
    orientation.marks = orientation.marks.map((m) => (joined.has(m.index) ? { ...m, text: `${m.text} joined` } : m));
    orientation.summary += gridNote(grid.ignored.map((g) => g.reason), grid.joined.map((i) => i + 1));
  }
  const ignored = grid?.ignored ?? [];
  const { damage, damageNote } = checkDamage(result, orientation, grid?.joined ?? []);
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
  };
  if (kind !== "case") return { ...base, note: null };
  if (cvError) return { ...base, note: `Marker check unavailable (${cvError}), so the size can't be measured.` };
  const marker = markers.find((m) => m.id === 0) ?? markers[0];
  if (!marker) return { ...base, note: "No marker found: lay marker 0 flat on the case top to measure its size." };
  const measured = caseAt(result.cartons.map((c) => c.box), centroid(marker.corners));
  if (measured < 0) return { ...base, note: "The marker isn't on a case the model found, so nothing was measured." };
  const c = result.cartons[measured];
  const n = measured + 1;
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
function gridNote(ignored: IgnoredReason[], joined: number[]): string {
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
    layerNote = `${out.reason} Comparing the cases with each other instead.`;
  }

  if (result.cartons.length < 2) return { orientation: null, orientationNote: layerNote };

  // 1. Faces: neighbouring fronts in a row should touch, with no side face showing between them.
  const faces = faceAlignment(result.cartons, result.width);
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
      detail:
        `Cases ${g.a + 1} and ${g.b + 1} aren't flush: ${overLimit(g.share * 100, pct(at))}% of a case width between their fronts` +
        `${g.sideShowing ? ", with a side face showing" : ""} (limit ${pct(at)}%)`,
    });
    outOfLine.add(g.a).add(g.b); // the bar between them says what is wrong; the cases show red
    gaps.push({ x0: g.x0, x1: g.x1, y0: g.y0, y1: g.y1, verdict: g.verdict, text: `${shortPct(g.share)}% gap` });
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
        `Case ${f.index + 1} flares out: its outer ${f.side} side shows (${overLimit(f.share * 100, pct(at))}% of its front's width, ` +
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
      detail: `Case ${i + 1}'s front sits ${overLimit(Math.abs(off), at, 1)}° off the others (limit ${at}°)`,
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
      text: caseNotes[i].length ? `${i + 1}: ${caseNotes[i].join(", ")}` : `${i + 1}`,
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
    `Alignment: ${plural(pairs, "neighbouring pair")} of fronts checked in ${plural(faces.rows.filter((r) => r.length > 1).length, "row")}` +
    (rel ? `, ${plural(rel.compared, "front")} compared for tilt` : "") +
    (findings.length ? `; ${plural(outOfLine.size, "case")} out of line` : "; all flush and square to each other") +
    (unchecked ? `. ${plural(unchecked, "case")} couldn't be checked, so a person should look` : "") +
    (tooSmall
      ? `. ${plural(tooSmall, "case")} ${tooSmall === 1 ? "is" : "are"} too small in the photo to measure gaps between fronts; ` +
        "move closer so each case fills more of the picture"
      : "") +
    (faces.unclear.length
      ? `. ${plural(faces.unclear.length, "end case")} (${faces.unclear.map((i) => i + 1).join(", ")}) show${faces.unclear.length === 1 ? "s" : ""} an outer side the camera may have seen round; photograph from in front of ${faces.unclear.length === 1 ? "it" : "them"} to check`
      : "");
  return { orientation: { basis: "relative", verdict, summary, findings, marks, planned: [], gaps }, orientationNote: layerNote };
}

/** The front face's rectangle in the photo and its edge points (the whole case when only one face shows). */
function frontRect(c: CartonResult["cartons"][number]): { rect: RotatedRect; points: readonly Point[] } | null {
  const f = c.faces;
  if (!f) {
    const rect = caseRect(c);
    return rect && { rect, points: c.outline.points };
  }
  const pts = c.outline.points.filter((p) => p.x >= f.front[0] - 1 && p.x <= f.front[1] + 1);
  const front = { ...c, outline: { ...c.outline, points: pts.length >= 3 ? pts : c.outline.points }, edge: c.frontEdge ?? c.edge };
  const rect = caseRect(front);
  return rect && { rect, points: front.outline.points };
}

/** A share as a percentage for a photo label: one decimal under 10%, so 4.3% doesn't read as 4%. */
const shortPct = (share: number) => (share < 0.1 ? (share * 100).toFixed(1) : String(Math.round(share * 100)));

const worst = (vs: readonly Verdict[]): Verdict => (vs.includes("fail") ? "fail" : vs.includes("review") ? "review" : "pass");

export function CaptureClient() {
  const [kind, setKind] = useState<CheckKind>("case");
  const [camera, setCamera] = useState<CameraState>({ status: "off" });
  const [shots, setShots] = useState<Shot[]>([]);
  const [model, setModel] = useState<ModelState>("loading");
  const [damageModel, setDamageModel] = useState<DamageModelState>("unknown");
  const [markerMm, setMarkerMm] = useState(DEFAULT_MARKER_MM);
  const [layerNo, setLayerNo] = useState(1);
  const [pallet, setPallet] = useState<LinePallet | null>(null);
  const [captureMode, setCaptureMode] = useState<CaptureMode>("manual");
  const unattended = captureMode === "still" || captureMode === "fixed";
  const fixedRef = useRef<FixedCameraState>(FIXED_CAMERA_START);
  const stillRef = useRef<StillCameraState>(STILL_CAMERA_START);
  const [stillStatus, setStillStatus] = useState<string | null>(null);
  /** Shots already sent by auto-save, so a redraw doesn't save twice. */
  const autoSavedRef = useRef(new Set<number>());
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextId = useRef(1);
  const urlsRef = useRef<string[]>([]);
  const autoRef = useRef<AutoCaptureState>({ readySince: null, lastShotAt: -Infinity });
  /** Each shot's "What it found" canvas, saved alongside the photo. */
  const overlaysRef = useRef(new Map<number, HTMLCanvasElement>());
  const [session, setSession] = useState<SessionState>(null);

  useEffect(() => {
    fetch("/api/session")
      .then((r) => (r.ok ? r.json() : null))
      .then((s: SessionState) => setSession(s), () => setSession(null));
  }, []);

  const { reading, error: liveError } = useAimAssist(videoRef, camera.status === "on");
  const aim = useMemo(() => (reading ? assessAim(reading, kind) : null), [reading, kind]);

  // Start downloading the model and OpenCV straight away, so the first photo doesn't wait for them.
  useEffect(() => {
    preloadOpenCv();
    loadCartonModel().then(
      () => setModel("ready"),
      (e) => setModel(e instanceof ModelMissingError ? "missing" : "error"),
    );
  }, []);

  // Stop the camera and free photo memory when leaving the page.
  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  async function startCamera() {
    setCamera({ status: "starting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no getUserMedia");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamera({ status: "on" });
    } catch (e) {
      setCamera({ status: "error", message: describeError(e) });
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCamera({ status: "off" });
  }

  function updateCheck(id: number, check: CheckState) {
    setShots((s) => s.map((x) => (x.id === id ? { ...x, check } : x)));
  }

  async function addShot(blob: Blob, width: number, height: number, auto = false) {
    const id = nextId.current++;
    const shotKind = kind;
    const shotMarkerMm = markerMm;
    const shotLayer = layerNo;
    const shotPallet = pallet?.id ?? null;
    const autoSave = auto && unattended && !!session?.signedIn;
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);
    // Unattended, drop the oldest photos (never one still saving) so the page doesn't grow forever.
    const dropped = new Set<number>();
    if (unattended) {
      for (const old of shotsRef.current.slice(FIXED_KEEP - 1)) {
        if (old.save.status === "saving") continue;
        dropped.add(old.id);
        URL.revokeObjectURL(old.url);
        overlaysRef.current.delete(old.id);
        autoSavedRef.current.delete(old.id);
      }
    }
    setShots((s) => [
      {
        id,
        kind: shotKind,
        layer: shotKind === "layer" ? shotLayer : null,
        url,
        width,
        height,
        takenAt: new Date().toISOString(),
        auto,
        check: { status: "checking" },
        blob,
        save: { status: "idle" },
        palletId: shotPallet,
        autoSave,
      },
      ...(dropped.size ? s.filter((x) => !dropped.has(x.id)) : s),
    ]);
    try {
      // from-image: turn phone photos upright using their EXIF orientation, as the <img> does.
      // One copy for the model, one for OpenCV: each worker takes (and closes) its own.
      const [forModel, forCv] = await Promise.all([
        createImageBitmap(blob, { imageOrientation: "from-image" }),
        createImageBitmap(blob, { imageOrientation: "from-image" }),
      ]);
      const [result, cv] = await Promise.all([
        detectCartons(forModel),
        analyzeImage(forCv, PHOTO_CV_SIDE).then(
          (r) => ({ ok: true as const, r }),
          (e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }),
        ),
      ]);
      const check = cv.ok
        ? buildCheck(shotKind, result, cv.r.markers, cv.r.sharpness, shotMarkerMm, null, shotLayer)
        : buildCheck(shotKind, result, [], null, shotMarkerMm, cv.message, shotLayer);
      updateCheck(id, { status: "done", check });
      setModel("ready");
      const run = result.damage.status;
      if (run !== "skipped") setDamageModel(run === "ran" ? "ready" : run);
    } catch (e) {
      updateCheck(id, { status: "error", message: checkError(e) });
      if (e instanceof ModelMissingError) setModel("missing");
    }
  }

  function takePhoto(auto = false) {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    canvas.toBlob((b) => b && void addShot(b, canvas.width, canvas.height, auto), "image/jpeg", 0.9);
  }

  // Auto-capture: once everything has stayed lined up for a moment, take the photo. A fixed
  // camera takes one per case: it waits for the case to leave before the next can fire. Once
  // movement stops: one photo per still moment, then it waits for something to move.
  const takePhotoRef = useRef(takePhoto);
  const shotsRef = useRef(shots);
  useEffect(() => {
    takePhotoRef.current = takePhoto;
    shotsRef.current = shots;
  });
  useEffect(() => {
    const now = performance.now();
    const ready = !!aim?.ready;
    if (captureMode === "fixed") {
      const step = stepFixedCamera(fixedRef.current, ready, now);
      fixedRef.current = step.state;
      if (step.fire) takePhotoRef.current(true);
      return;
    }
    if (captureMode === "still") {
      if (!reading) return;
      const motion = reading.motion ?? null;
      const step = stepStillCamera(stillRef.current, ready, motion, now);
      stillRef.current = step.state;
      setStillStatus(stillCameraStatus(step.state, aim?.checks ?? [], motion));
      if (step.fire) takePhotoRef.current(true);
      return;
    }
    const step = stepAutoCapture(autoRef.current, captureMode === "auto" && ready, now);
    autoRef.current = step.state;
    if (step.fire) takePhotoRef.current(true);
  }, [aim, reading, captureMode]);

  function fromFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      void addShot(file, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  function removeShot(id: number) {
    overlaysRef.current.delete(id);
    setShots((s) => {
      const shot = s.find((x) => x.id === id);
      if (shot) URL.revokeObjectURL(shot.url);
      return s.filter((x) => x.id !== id);
    });
  }

  async function saveShot(shot: Shot) {
    if (shot.check.status !== "done") return;
    const setSave = (save: SaveState) => setShots((s) => s.map((x) => (x.id === shot.id ? { ...x, save } : x)));
    setSave({ status: "saving" });
    try {
      const photo = await shrinkJpeg(shot.blob, SAVED_PHOTO_SIDE);
      const overlay = overlaysRef.current.get(shot.id);
      const found = overlay ? await canvasJpeg(overlay) : null;
      const form = new FormData();
      form.set("record", JSON.stringify(toSavedInput(shot, shot.check.check, photo)));
      form.set("photo", photo.blob, "photo.jpg");
      if (found) form.set("found", found, "found.jpg");
      const res = await fetch("/api/checks", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (res.status === 401) setSession((s) => (s ? { ...s, signedIn: false } : s));
      if (!res.ok || !body.id) throw new Error(body.error ?? `The server answered ${res.status}.`);
      setSave({ status: "saved", id: body.id });
    } catch (e) {
      setSave({ status: "error", message: e instanceof Error ? e.message : "The check couldn't be saved." });
    }
  }

  const mode = MODES.find((m) => m.kind === kind)!;
  const live = camera.status === "on";

  return (
    <div className="flex flex-col gap-6">
      {/* The camera keeps a phone-like width; checked photos below use the full page width. */}
      <div className="flex w-full max-w-3xl flex-col gap-6">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">What are you checking?</legend>
          <div className="flex flex-wrap gap-2">
            {MODES.map((m) => (
              <label
                key={m.kind}
                className={`cursor-pointer rounded-full border px-4 py-2 text-sm has-[:focus-visible]:outline-2 ${
                  kind === m.kind
                    ? "border-foreground bg-foreground text-background"
                    : "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
                }`}
              >
                <input type="radio" name="kind" value={m.kind} checked={kind === m.kind} onChange={() => setKind(m.kind)} className="sr-only" />
                {m.label}
              </label>
            ))}
          </div>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {mode.hint}{" "}
            {kind !== "pallet" && (
              <Link href="/marker" className="underline">
                Print the markers
              </Link>
            )}
          </p>
        </fieldset>

        <PalletPicker signedIn={!!session?.signedIn} kind={kind} pallet={pallet} onChange={setPallet} />

        <section className="flex flex-col gap-3">
          <div
            className={`relative overflow-hidden rounded-lg bg-zinc-900 ring-4 transition-colors ${
              live && aim?.ready ? "ring-emerald-500" : "ring-transparent"
            }`}
            style={{ aspectRatio: "16 / 9" }}
          >
            <video ref={videoRef} playsInline muted className={`h-full w-full object-contain ${live ? "" : "hidden"}`} />
            {live && <AimOverlay reading={reading} checks={aim?.checks ?? []} />}
            {!live && (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-zinc-300">
                {camera.status === "starting" ? "Starting the camera…" : camera.status === "error" ? camera.message : "Camera is off"}
              </div>
            )}
          </div>
          {live && <AimChecklist checks={aim?.checks ?? []} ready={!!aim?.ready} error={liveError} />}
          {shots[0] && <StackLight shot={shots[0]} />}
          <div className="flex flex-wrap items-center gap-2">
            {live ? (
              <>
                <button type="button" onClick={() => takePhoto()} className="rounded-md bg-foreground px-4 py-2 font-medium text-background">
                  Take photo
                </button>
                <button type="button" onClick={stopCamera} className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
                  Stop camera
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={startCamera}
                disabled={camera.status === "starting"}
                className="rounded-md bg-foreground px-4 py-2 font-medium text-background disabled:opacity-50"
              >
                Start camera
              </button>
            )}
            <label className="cursor-pointer rounded-md border border-zinc-300 px-4 py-2 has-[:focus-visible]:outline-2 dark:border-zinc-700">
              Use the camera app
              <input type="file" accept="image/*" capture="environment" onChange={fromFile} className="sr-only" />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <label className="flex items-center gap-2">
              Take the photo
              <select
                value={captureMode}
                onChange={(e) => {
                  fixedRef.current = FIXED_CAMERA_START;
                  stillRef.current = STILL_CAMERA_START;
                  autoRef.current = { readySince: null, lastShotAt: -Infinity };
                  setStillStatus(null);
                  setCaptureMode(e.target.value as CaptureMode);
                }}
                className="rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
              >
                {CAPTURE_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              {unattended && session?.signedIn && <span className="text-zinc-500">saved straight away</span>}
            </label>
            {captureMode === "still" && camera.status === "on" && stillStatus && (
              <span role="status" className="text-zinc-600 dark:text-zinc-400">
                {stillStatus}
              </span>
            )}
            {unattended && session?.signedIn && (
              <Link href={pallet ? `/line?pallet=${encodeURIComponent(pallet.id)}` : "/line"} target="_blank" className="underline">
                Show the signal on another screen
              </Link>
            )}
            <label className="flex items-center gap-2">
              Printed marker size
              <input
                type="number"
                min={10}
                max={300}
                step={0.5}
                value={markerMm}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0) setMarkerMm(v);
                }}
                className="w-20 rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
              />
              mm
            </label>
            {kind === "layer" && (
              <label className="flex items-center gap-2">
                Layer number
                <input
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  value={layerNo}
                  onChange={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (v >= 1) setLayerNo(v);
                  }}
                  className="w-16 rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
                />
                <span className="text-zinc-500">({layerPattern(PATTERN, layerNo).name} of {PATTERN.name.toLowerCase()})</span>
              </label>
            )}
          </div>
        </section>

      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Checked photos</h2>
          <ModelStatus state={model} damage={damageModel} />
        </div>
        {shots.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">None yet. Take or choose a photo of one or more cases.</p>
        ) : (
          <ul className="flex flex-col gap-6">
            {shots.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 text-sm">
                <ShotView
                  shot={s}
                  label={`${MODES.find((m) => m.kind === s.kind)!.label} photo ${s.id}`}
                  onDrawn={(c) => {
                    overlaysRef.current.set(s.id, c);
                    if (s.autoSave && !autoSavedRef.current.has(s.id)) {
                      autoSavedRef.current.add(s.id);
                      void saveShot(s);
                    }
                  }}
                />
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <ShotSummary shot={s} />
                  <div className="flex items-center gap-4">
                    <SaveControl shot={s} session={session} onSave={() => void saveShot(s)} />
                    <button type="button" onClick={() => removeShot(s.id)} className="text-zinc-500 underline">
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-zinc-500">
          The checks run here on this device. A photo leaves it only when you press &quot;Save check&quot; (signed in), and then
          only you can see it, under Saved checks. Each case gets two checks: alignment (how it sits against its
          neighbours or the layer plan) and damage (a second model looks for crushed, torn or dented cases). The
          tape and label checks are not built yet.
        </p>
      </section>
    </div>
  );
}

const LIGHT = {
  PASS: { text: "PASS", note: "Carry on", ring: "bg-good text-black" },
  HOLD: { text: "HOLD", note: "A person should look first", ring: "bg-amber-400 text-black" },
  REJECT: { text: "REJECT", note: "Take it off the line", ring: "bg-critical text-white" },
} as const;

/** The newest photo's verdict as a line signal, big enough to read from a few metres away. */
function StackLight({ shot }: { shot: Shot }) {
  if (shot.check.status === "error") return null;
  const light = shot.check.status === "done" ? LIGHT[signalOf(overallVerdict(shot.check.check))] : null;
  return (
    <div role="status" aria-live="polite" className={`flex items-center justify-between gap-3 rounded-lg px-4 py-3 ${light ? light.ring : "bg-zinc-800 text-zinc-300"}`}>
      <span className="text-2xl font-bold tracking-wide">{light ? light.text : "Checking…"}</span>
      <span className="text-sm">
        {light ? light.note : ""}
        {shot.save.status === "saved" ? " · saved" : shot.save.status === "saving" ? " · saving…" : shot.save.status === "error" ? " · not saved" : ""}
      </span>
    </div>
  );
}

function ModelStatus({ state, damage }: { state: ModelState; damage: DamageModelState }) {
  const text = {
    loading: "Loading the carton model…",
    ready: "Carton model ready",
    missing: "Carton model not available on this server",
    error: "Carton model failed to load",
  }[state];
  const damageText = { unknown: "", ready: "damage model ready", missing: "damage model not on this server", error: "damage model failed to load" }[
    damage
  ];
  const tone =
    state === "ready" && (damage === "ready" || damage === "unknown")
      ? "text-emerald-700 dark:text-emerald-400"
      : state === "loading"
        ? "text-zinc-500"
        : "text-amber-700 dark:text-amber-400";
  return <span className={`text-sm ${tone}`}>{damageText && state === "ready" ? `${text}, ${damageText}` : text}</span>;
}

/** The photo as taken, next to what the checks found on it (stacked on narrow screens). */
function ShotView({ shot, label, onDrawn }: { shot: Shot; label: string; onDrawn: (c: HTMLCanvasElement) => void }) {
  const caption = "text-xs font-medium uppercase tracking-wide text-zinc-500";
  const [heat, setHeat] = useState(true);
  const flagged = shot.check.status === "done" && !!shot.check.check.damage?.findings.length;
  const found =
    shot.check.status === "done" ? (
      <>
        <CartonOverlay url={shot.url} check={shot.check.check} label={`${label}, what the checks found`} onDrawn={onDrawn} showHeat={heat} />
        {flagged && (
          <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} />
            Show where the damage model sees damage
          </label>
        )}
      </>
    ) : (
      <div className="flex aspect-[4/3] w-full items-center justify-center rounded-md bg-zinc-100 text-zinc-500 dark:bg-zinc-900">
        {shot.check.status === "checking" ? "Checking…" : "Check failed"}
      </div>
    );
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <figure className="flex flex-col gap-1">
        <figcaption className={caption}>Photo</figcaption>
        {/* A local photo just taken (blob URL): next/image can't optimise it, so a plain img is right. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.url} alt={label} className="w-full rounded-md bg-zinc-100 dark:bg-zinc-900" />
      </figure>
      <figure className="flex flex-col gap-1">
        <figcaption className={caption}>What it found</figcaption>
        {found}
      </figure>
    </div>
  );
}

function ShotSummary({ shot }: { shot: Shot }) {
  const { check } = shot;
  if (check.status === "checking") return <span className="text-zinc-600 dark:text-zinc-400">Checking…</span>;
  if (check.status === "error") return <span className="text-amber-700 dark:text-amber-400">{check.message}</span>;
  const { result, measurement, measured, markers, note, orientation, orientationNote, damage, damageNote } = check.check;
  const n = result.cartons.length;
  return (
    <div className="flex flex-col gap-1 text-zinc-700 dark:text-zinc-300">
      <span>
        <strong>{n === 0 ? "No cases found" : `${n} case${n === 1 ? "" : "s"} found`}</strong>
        {n > 0 && ` · confidence ${result.cartons.map((c, i) => `${i + 1}: ${Math.round(c.score * 100)}%`).join(", ")}`}
        {` · ${(result.ms / 1000).toFixed(1)} s`}
        {shot.auto && " · taken automatically"}
      </span>
      {shot.kind !== "pallet" && (
        <span>
          {markers.length === 0 ? "No markers found" : `Marker${markers.length === 1 ? "" : "s"} found: ${markers.map((m) => `#${m.id}`).join(", ")}`}
        </span>
      )}
      {measurement && (
        <span>
          <strong>
            Case {measured + 1}: {Math.round(measurement.lengthMm)} × {Math.round(measurement.widthMm)} mm
          </strong>{" "}
          (±{Math.max(1, Math.round(measurement.resolutionMm))} mm from the outline&apos;s resolution · {check.check.markerMm} mm marker
          · tilt {measurement.skew.toFixed(2)})
        </span>
      )}
      {note && <span className="text-amber-700 dark:text-amber-400">{note}</span>}
      {n > 0 && (
        <span className="flex flex-wrap items-center gap-2" aria-label="Checks">
          <CheckBadge name="Alignment" verdict={orientation?.verdict ?? null} title={orientation ? undefined : orientationNote ?? "Needs two or more cases in view"} />
          <CheckBadge name="Damage" verdict={damage?.verdict ?? null} title={damage ? undefined : damageNote ?? undefined} />
        </span>
      )}
      {orientation && <span>{orientation.summary}</span>}
      {orientation && <FindingList findings={orientation.findings} />}
      {orientationNote && <span className="text-amber-700 dark:text-amber-400">{orientationNote}</span>}
      {damage && <span>{damage.summary}</span>}
      {damage && <FindingList findings={damage.findings} />}
      {damageNote && <span className="text-amber-700 dark:text-amber-400">{damageNote}</span>}
    </div>
  );
}

function FindingList({ findings }: { findings: Finding[] }) {
  if (!findings.length) return null;
  return (
    <ul className="ml-5 list-disc">
      {findings.map((f, i) => (
        <li key={i} className={f.verdict === "fail" ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}>
          {f.detail}
        </li>
      ))}
    </ul>
  );
}

/** "Save check" once the check is done; a sign-in link when signed out; nothing without a backend. */
function SaveControl({ shot, session, onSave }: { shot: Shot; session: SessionState; onSave: () => void }) {
  if (!session?.backend || shot.check.status !== "done") return null;
  if (!session.signedIn) {
    return (
      <Link href="/login?next=/capture" className="text-zinc-600 underline dark:text-zinc-400">
        Sign in to save
      </Link>
    );
  }
  const { save } = shot;
  if (save.status === "saved") {
    return (
      <Link href={`/checks/${save.id}`} className="text-emerald-700 underline dark:text-emerald-400">
        Saved ✓ View
      </Link>
    );
  }
  return (
    <span className="flex items-center gap-2">
      {save.status === "error" && <span className="text-red-700 dark:text-red-400">{save.message}</span>}
      <button
        type="button"
        onClick={onSave}
        disabled={save.status === "saving"}
        className="rounded-md bg-foreground px-3 py-1.5 font-medium text-background hover:opacity-90 disabled:opacity-50"
      >
        {save.status === "saving" ? "Saving…" : save.status === "error" ? "Try again" : "Save check"}
      </button>
    </span>
  );
}
