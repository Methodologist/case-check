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
  /** Movement since the previous reading (see frameMotion), or null before there are two frames. */
  motion?: number | null;
}

export const AIM_LIMITS = {
  /** Marker skew (longest/shortest side) up to this counts as straight on. */
  maxSkew: 1.1,
  /** Starting value; tune on real phone photos. */
  minSharpness: 50,
  /** A case closer than this share of the frame to an edge counts as cut off. */
  edgeMargin: 0.02,
};

/**
 * Markers give millimetres, but every check also runs without them, so having none in view doesn't
 * hold up the photo: `without` says what is lost. Some but not all means the rest are out of view.
 */
const RULES: Record<CheckKind, { markers: number; without: string }> = {
  case: { markers: 1, without: "No marker: size won't be measured" }, // marker 0 lying on the case top
  layer: { markers: 4, without: "No corner markers: cases compared with each other" }, // markers 0-3 at the layer's corners
  pallet: { markers: 0, without: "" }, // side views: no marker needed
};

/** "note" is worth knowing but doesn't hold up the photo. */
export type AimState = "ok" | "note" | "fix" | "waiting";
export interface AimCheck {
  key: "marker" | "tilt" | "sharp" | "frame" | "top";
  state: AimState;
  message: string;
}

export function assessAim(r: AimReading, kind: CheckKind): { checks: AimCheck[]; ready: boolean } {
  const checks: AimCheck[] = [];
  const need = RULES[kind].markers;
  const found = r.markers.length;

  if (need > 0 && found === 0) {
    checks.push({ key: "marker", state: "note", message: RULES[kind].without });
  } else if (need > 0) {
    checks.push(
      found >= need
        ? { key: "marker", state: "ok", message: need === 1 ? "Marker found" : `All ${need} markers found` }
        : {
            key: "marker",
            state: "fix",
            message: `${found} of ${need} corner markers in view`,
          },
    );
    const skew = Math.max(...r.markers.map((m) => markerSkew(m.corners)));
    checks.push(
      skew <= AIM_LIMITS.maxSkew
        ? { key: "tilt", state: "ok", message: "Straight on" }
        : { key: "tilt", state: "fix", message: `Hold the phone flatter over it (tilt ${skew.toFixed(2)})` },
    );
  }

  checks.push(
    r.sharpness >= AIM_LIMITS.minSharpness
      ? { key: "sharp", state: "ok", message: "Sharp" }
      : { key: "sharp", state: "fix", message: "Hold still, the picture is blurred" },
  );

  checks.push(frameCheck(r, kind));
  if (kind === "case") checks.push(topCheck(r));
  return { checks, ready: !blocker(checks) };
}

/** What to sort out first: something to fix, else something still being waited for. */
export function blocker(checks: readonly AimCheck[]): AimCheck | undefined {
  return checks.find((c) => c.state === "fix") ?? checks.find((c) => c.state === "waiting");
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

/**
 * Movement between two frames: the share of pixels, on small grey copies of the same size, that
 * changed by more than pixelDelta levels. The copies are tiny (about 80 pixels wide), so sensor
 * noise is averaged away. Set from a photo of four boxes on carpet moved about as a test video:
 * shake of 2 to 6 pixels in 608 scored under 1% nine times in ten, a slow creep about 3%, quick
 * movement about 18%. Check them again on the real camera.
 */
export const MOTION = { pixelDelta: 24, stillBelow: 0.015, movedAbove: 0.05 };

/**
 * A grey copy of an RGBA image, each pixel the average of a k x k block. Plain averaging, because a
 * quick resize skips pixels, and fine texture (carpet, print) then flickers when nothing moved.
 */
export function averageGrey(rgba: Uint8ClampedArray, width: number, height: number, k: number): { grey: Uint8Array; width: number } {
  const w = Math.floor(width / k), h = Math.floor(height / k);
  const grey = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        for (let i = 0; i < k; i++) {
          const p = 4 * ((y * k + j) * width + x * k + i);
          sum += rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29;
        }
      }
      grey[y * w + x] = Math.round(sum / (256 * k * k));
    }
  }
  return { grey, width: w };
}

/**
 * A pixel only counts as changed if it falls outside the range of the previous frame's pixel and
 * its eight neighbours. A hand-held phone's shake shifts the whole picture by less than one of
 * these pixels (about 1% of the frame's width), so it doesn't count; a case or an arm moving does.
 */
export function frameMotion(prev: Uint8Array, cur: Uint8Array, width: number): number {
  if (prev.length !== cur.length || cur.length === 0) return 1;
  const height = cur.length / width;
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let lo = 255, hi = 0;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const v = prev[ny * width + nx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      const v = cur[y * width + x];
      if (v < lo - MOTION.pixelDelta || v > hi + MOTION.pixelDelta) changed++;
    }
  }
  return changed / cur.length;
}

/** Once movement stops: how long the view must stay still and lined up before the photo. */
export const STILL_CAMERA = { holdMs: 1000 };

export interface StillCameraState {
  /** When the view became still and lined up, or null while it isn't. */
  readySince: number | null;
  /** False after a shot until something moves (motion over movedAbove). */
  armed: boolean;
}

export const STILL_CAMERA_START: StillCameraState = { readySince: null, armed: true };

/**
 * Auto-capture that waits for movement to stop: one photo once the view has been still and lined
 * up for holdMs, then none until something moves again, such as the robot placing the next layer.
 * A view that never stops being lined up (a pallet that stays put) is photographed once per
 * movement, not every few seconds. Between stillBelow and movedAbove it neither holds nor re-arms,
 * so a little flicker can't trigger a second photo of the same thing.
 */
export function stepStillCamera(
  s: StillCameraState,
  ready: boolean,
  motion: number | null,
  now: number,
): { state: StillCameraState; fire: boolean } {
  if (!s.armed) {
    const moved = motion !== null && motion >= MOTION.movedAbove;
    return { state: moved ? STILL_CAMERA_START : s, fire: false };
  }
  const still = motion !== null && motion < MOTION.stillBelow;
  if (!ready || !still) return { state: { ...s, readySince: null }, fire: false };
  const readySince = s.readySince ?? now;
  if (now - readySince >= STILL_CAMERA.holdMs) return { state: { readySince: null, armed: false }, fire: true };
  return { state: { ...s, readySince }, fire: false };
}

/** What the still camera is waiting for, in words for the person watching. */
export function stillCameraStatus(s: StillCameraState, checks: readonly AimCheck[], motion: number | null): string {
  if (!s.armed) return "Photo taken. The next one waits until something moves.";
  if (motion === null || motion >= MOTION.stillBelow) return "Waiting for movement to stop…";
  const first = blocker(checks);
  if (first) return `Still, but not lined up yet. ${first.message}`;
  return "Still and lined up: taking the photo in a moment.";
}
