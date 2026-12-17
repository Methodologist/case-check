/**
 * Live aim assist: what the camera sees right now, turned into short instructions ("Hold the phone
 * flatter") and a single "ready" signal, plus the timing for taking the photo automatically.
 *
 * Inputs come from two background workers: OpenCV (markers and sharpness, several times a second)
 * and the carton model (case boxes, about once a second). Pure functions, so they are tested.
 */
import type { CheckKind } from "../results/types";
import { markerSkew, type Point } from "../scale";
import type { Box } from "./carton-seg";
import { caseAt, centroid, MIN_FILL } from "./measure";

export interface SeenMarker {
  id: number;
  corners: Point[];
}

export interface AimReading {
  /** Frame size, in the video's pixels (all coordinates below use these). */
  width: number;
  height: number;
  markers: SeenMarker[];
  /** Variance of the Laplacian on a 480-pixel-wide grey copy: low means blurred. */
  sharpness: number;
  /** Case boxes from the most recent model run, or null before the first one. */
  cases: Box[] | null;
  /** For each case, how much of its smallest rectangle its outline fills (see outlineFill). */
  fills?: number[] | null;
}

export const AIM_LIMITS = {
  /** Marker skew (longest/shortest side) up to this counts as straight on. */
  maxSkew: 1.1,
  /** Starting value; tune on real phone photos. */
  minSharpness: 50,
  /** A case closer than this share of the frame to an edge counts as cut off. */
  edgeMargin: 0.02,
};

const RULES: Record<CheckKind, { markers: number }> = {
  case: { markers: 1 }, // marker 0 lying on the case top
  layer: { markers: 4 }, // markers 0-3 at the layer's corners
  pallet: { markers: 0 }, // side views: no marker needed
};

export type AimState = "ok" | "fix" | "waiting";
export interface AimCheck {
  key: "marker" | "tilt" | "sharp" | "frame" | "top";
  state: AimState;
  message: string;
}

export function assessAim(r: AimReading, kind: CheckKind): { checks: AimCheck[]; ready: boolean } {
  const checks: AimCheck[] = [];
  const need = RULES[kind].markers;

  if (need > 0) {
    const found = r.markers.length;
    checks.push(
      found >= need
        ? { key: "marker", state: "ok", message: need === 1 ? "Marker found" : `All ${need} markers found` }
        : {
            key: "marker",
            state: "fix",
            message: need === 1 ? "Put the marker in view" : `${found} of ${need} corner markers in view`,
          },
    );
    if (found === 0) {
      checks.push({ key: "tilt", state: "waiting", message: "Angle: waiting for a marker" });
    } else {
      const skew = Math.max(...r.markers.map((m) => markerSkew(m.corners)));
      checks.push(
        skew <= AIM_LIMITS.maxSkew
          ? { key: "tilt", state: "ok", message: "Straight on" }
          : { key: "tilt", state: "fix", message: `Hold the phone flatter over it (tilt ${skew.toFixed(2)})` },
      );
    }
  }

  checks.push(
    r.sharpness >= AIM_LIMITS.minSharpness
      ? { key: "sharp", state: "ok", message: "Sharp" }
      : { key: "sharp", state: "fix", message: "Hold still, the picture is blurred" },
  );

  checks.push(frameCheck(r, kind));
  if (kind === "case") checks.push(topCheck(r));
  return { checks, ready: checks.every((c) => c.state === "ok") };
}

/** The case being checked: the one with the marker on it; without a marker, the biggest one. */
function targetCase(r: AimReading): number {
  if (!r.cases?.length) return -1;
  const i = r.markers.length ? caseAt(r.cases, centroid(r.markers[0].corners)) : -1;
  if (i >= 0) return i;
  const areas = r.cases.map(area);
  return areas.indexOf(Math.max(...areas));
}

/** Measuring needs only the top in view: its outline must be close to a rectangle (as in measureCase). */
function topCheck(r: AimReading): AimCheck {
  const i = targetCase(r);
  const fill = i >= 0 ? r.fills?.[i] : undefined;
  if (fill === undefined) return { key: "top", state: "waiting", message: "Top view: waiting for the case" };
  return fill >= MIN_FILL
    ? { key: "top", state: "ok", message: "Only the top in view" }
    : { key: "top", state: "fix", message: "Hold the phone straight above the case so only its top shows" };
}

function frameCheck(r: AimReading, kind: CheckKind): AimCheck {
  if (r.cases === null) return { key: "frame", state: "waiting", message: "Looking for cases…" };
  if (r.cases.length === 0) return { key: "frame", state: "fix", message: "No case found, point the camera at it" };
  let target: Box;
  if (kind === "case") {
    target = r.cases[targetCase(r)];
  } else {
    target = [
      Math.min(...r.cases.map((b) => b[0])),
      Math.min(...r.cases.map((b) => b[1])),
      Math.max(...r.cases.map((b) => b[2])),
      Math.max(...r.cases.map((b) => b[3])),
    ];
  }
  const mx = r.width * AIM_LIMITS.edgeMargin, my = r.height * AIM_LIMITS.edgeMargin;
  const cut = target[0] < mx || target[1] < my || target[2] > r.width - mx || target[3] > r.height - my;
  const what = kind === "case" ? "the case" : kind === "layer" ? "the layer" : "the stack";
  return cut
    ? { key: "frame", state: "fix", message: `Move back, ${what} is cut off at the edge` }
    : { key: "frame", state: "ok", message: `Whole ${what.replace("the ", "")} in view` };
}

const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

export interface AutoCaptureState {
  /** When "ready" started, or null while not ready. */
  readySince: number | null;
  lastShotAt: number;
}

export const AUTO_CAPTURE = { holdMs: 1000, cooldownMs: 3000 };

/** Take the photo once everything has been lined up for holdMs, at most once per cooldownMs. */
export function stepAutoCapture(s: AutoCaptureState, ready: boolean, now: number): { state: AutoCaptureState; fire: boolean } {
  if (!ready) return { state: { ...s, readySince: null }, fire: false };
  const readySince = s.readySince ?? now;
  if (now - readySince >= AUTO_CAPTURE.holdMs && now - s.lastShotAt >= AUTO_CAPTURE.cooldownMs) {
    return { state: { readySince: null, lastShotAt: now }, fire: true };
  }
  return { state: { ...s, readySince }, fire: false };
}

/** Fixed camera: how long the view must stay clear (no case lined up) before the next case can fire. */
export const FIXED_CAMERA = { clearMs: 700 };

export interface FixedCameraState extends AutoCaptureState {
  /** False after a shot until the case has left the view for clearMs. */
  armed: boolean;
  clearSince: number | null;
}

export const FIXED_CAMERA_START: FixedCameraState = { readySince: null, lastShotAt: -Infinity, armed: true, clearSince: null };

/**
 * Auto-capture for a camera on a stand: one photo per case. After a shot it waits for the view to
 * be clear for a moment (the case moved on) before it can fire again, so a case that stops in
 * front of the camera is photographed once, not every few seconds.
 */
export function stepFixedCamera(s: FixedCameraState, ready: boolean, now: number): { state: FixedCameraState; fire: boolean } {
  if (!s.armed) {
    if (ready) return { state: { ...s, readySince: null, clearSince: null }, fire: false };
    const clearSince = s.clearSince ?? now;
    return { state: { ...s, readySince: null, clearSince, armed: now - clearSince >= FIXED_CAMERA.clearMs }, fire: false };
  }
  const step = stepAutoCapture(s, ready, now);
  return { state: { ...step.state, armed: !step.fire, clearSince: null }, fire: step.fire };
}
