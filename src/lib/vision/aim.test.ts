import { describe, expect, it } from "vitest";
import {
  AIM_LIMITS,
  assessAim,
  AUTO_CAPTURE,
  averageGrey,
  FIXED_CAMERA,
  FIXED_CAMERA_START,
  frameMotion,
  MOTION,
  STILL_CAMERA,
  STILL_CAMERA_START,
  stepAutoCapture,
  stepFixedCamera,
  stepStillCamera,
  stillCameraStatus,
  type AimReading,
} from "./aim";

const marker = (x: number, y: number, side = 60, stretch = 1) => ({
  id: 0,
  corners: [
    { x, y },
    { x: x + side * stretch, y },
    { x: x + side * stretch, y: y + side },
    { x, y: y + side },
  ],
});

const good: AimReading = {
  width: 1280,
  height: 720,
  markers: [marker(600, 300)],
  sharpness: AIM_LIMITS.minSharpness + 100,
  cases: [[400, 150, 900, 600]],
  fills: [0.97],
};

const state = (r: AimReading, kind: "case" | "layer" | "pallet" = "case") =>
  Object.fromEntries(assessAim(r, kind).checks.map((c) => [c.key, c.state]));

describe("assessAim", () => {
  it("is ready when the marker is square, the picture sharp and the case fully in view", () => {
    expect(assessAim(good, "case").ready).toBe(true);
  });

  it("is ready without markers, noting what that loses", () => {
    for (const kind of ["case", "layer"] as const) {
      const { checks, ready } = assessAim({ ...good, markers: [] }, kind);
      expect(checks[0]).toMatchObject({ key: "marker", state: "note" });
      expect(checks.some((c) => c.key === "tilt")).toBe(false);
      expect(ready).toBe(true);
    }
  });

  it("still holds back without markers when something else is wrong", () => {
    expect(assessAim({ ...good, markers: [], sharpness: 0 }, "layer").ready).toBe(false);
    expect(assessAim({ ...good, markers: [], cases: null }, "layer").ready).toBe(false);
  });

  it("asks for a flatter view when the marker looks stretched", () => {
    expect(state({ ...good, markers: [marker(600, 300, 60, 1.25)] }).tilt).toBe("fix");
  });

  it("asks to hold still when the picture is blurred", () => {
    expect(state({ ...good, sharpness: AIM_LIMITS.minSharpness - 1 }).sharp).toBe("fix");
  });

  it("waits for the first model result, then flags a case cut off at the edge", () => {
    expect(state({ ...good, cases: null }).frame).toBe("waiting");
    expect(state({ ...good, cases: [] }).frame).toBe("fix");
    expect(state({ ...good, cases: [[400, 150, 1279, 600]] }).frame).toBe("fix");
  });

  it("judges the case the marker is on, not a neighbour cut off at the edge", () => {
    expect(state({ ...good, cases: [[400, 150, 900, 600], [1000, 0, 1280, 720]], fills: [0.97, 0.4] })).toMatchObject({ frame: "ok", top: "ok" });
  });

  it("asks for a view straight down when more than the case top shows", () => {
    expect(state({ ...good, fills: [0.7] }).top).toBe("fix");
    expect(state({ ...good, fills: null }).top).toBe("waiting");
    expect(assessAim({ ...good, fills: [0.7] }, "case").ready).toBe(false);
  });

  it("asks for the rest when only some of a layer's corner markers show", () => {
    expect(state(good, "layer").marker).toBe("fix");
    expect(assessAim(good, "layer").ready).toBe(false);
    const four = [marker(100, 100), marker(1000, 100), marker(100, 500), marker(1000, 500)];
    expect(state({ ...good, markers: four, cases: [[50, 50, 1200, 650]] }, "layer").marker).toBe("ok");
  });

  it("needs no marker for a finished pallet", () => {
    const checks = assessAim({ ...good, markers: [] }, "pallet");
    expect(checks.checks.map((c) => c.key)).toEqual(["sharp", "frame"]);
    expect(checks.ready).toBe(true);
  });
});

describe("stepAutoCapture", () => {
  const start = { readySince: null, lastShotAt: -Infinity };

  it("fires only after being ready for the hold time", () => {
    let s = stepAutoCapture(start, true, 1000);
    expect(s.fire).toBe(false);
    s = stepAutoCapture(s.state, true, 1000 + AUTO_CAPTURE.holdMs - 1);
    expect(s.fire).toBe(false);
    s = stepAutoCapture(s.state, true, 1000 + AUTO_CAPTURE.holdMs);
    expect(s.fire).toBe(true);
  });

  it("starts the hold again after any moment of not being ready", () => {
    let s = stepAutoCapture(start, true, 0);
    s = stepAutoCapture(s.state, false, 500);
    s = stepAutoCapture(s.state, true, 900);
    expect(stepAutoCapture(s.state, true, 900 + AUTO_CAPTURE.holdMs - 1).fire).toBe(false);
  });

  it("waits out the cooldown between automatic photos", () => {
    const after = { readySince: null, lastShotAt: 10_000 };
    let s = stepAutoCapture(after, true, 10_100);
    s = stepAutoCapture(s.state, true, 10_100 + AUTO_CAPTURE.holdMs);
    expect(s.fire).toBe(false); // still inside the cooldown
    expect(stepAutoCapture(s.state, true, 10_000 + AUTO_CAPTURE.cooldownMs).fire).toBe(true);
  });
});

describe("stepFixedCamera", () => {
  /** Feed readings every 100 ms; return the times it fired. */
  function run(readings: [from: number, to: number, ready: boolean][]) {
    let s = FIXED_CAMERA_START;
    const fired: number[] = [];
    for (const [from, to, ready] of readings) {
      for (let t = from; t < to; t += 100) {
        const step = stepFixedCamera(s, ready, t);
        s = step.state;
        if (step.fire) fired.push(t);
      }
    }
    return fired;
  }

  it("photographs a case that stays put only once", () => {
    expect(run([[0, 20_000, true]])).toEqual([AUTO_CAPTURE.holdMs]);
  });

  it("fires again once the case has left and the next one is lined up", () => {
    // Readings every 100 ms: the clear stretch needs one more than clearMs / 100 to measure clearMs.
    const gone = 5000 + FIXED_CAMERA.clearMs + 100;
    expect(run([[0, 5000, true], [5000, gone, false], [gone, gone + 3000, true]])).toEqual([AUTO_CAPTURE.holdMs, gone + AUTO_CAPTURE.holdMs]);
  });

  it("doesn't re-arm on a flicker shorter than clearMs", () => {
    expect(run([[0, 5000, true], [5000, 5300, false], [5300, 12_000, true]])).toEqual([AUTO_CAPTURE.holdMs]);
  });
});

describe("averageGrey", () => {
  it("averages each block, so a fine checkerboard is flat grey wherever it lands", () => {
    const board = (shift: number) =>
      Uint8ClampedArray.from({ length: 8 * 8 * 4 }, (_, i) => ((((i >> 2) % 8) + Math.floor((i >> 2) / 8) + shift) % 2 ? 200 : 100));
    const a = averageGrey(board(0), 8, 8, 4);
    expect(a.width).toBe(2);
    expect([...a.grey]).toEqual([150, 150, 150, 150]);
    expect([...averageGrey(board(1), 8, 8, 4).grey]).toEqual([...a.grey]);
  });
});

describe("frameMotion", () => {
  const W = 20, H = 20;
  /** A bright square on a dark floor, its left edge at x. */
  const scene = (x: number) => Uint8Array.from({ length: W * H }, (_, i) => (i % W >= x && i % W < x + 8 && i >= 5 * W && i < 13 * W ? 200 : 60));

  it("is 0 for the same frame and ignores changes up to pixelDelta", () => {
    const a = scene(4);
    expect(frameMotion(a, a, W)).toBe(0);
    expect(frameMotion(a, a.map((v, i) => v + (i % 2 ? MOTION.pixelDelta : -MOTION.pixelDelta)), W)).toBe(0);
  });

  it("ignores the picture shifting by one pixel, as hand shake does", () => {
    expect(frameMotion(scene(4), scene(5), W)).toBe(0);
  });

  it("counts something moving further than that, or appearing", () => {
    expect(frameMotion(scene(4), scene(9), W)).toBeGreaterThan(MOTION.movedAbove);
    expect(frameMotion(new Uint8Array(W * H).fill(60), scene(4), W)).toBeCloseTo(64 / 400);
  });

  it("treats frames of different sizes as all changed", () => {
    expect(frameMotion(new Uint8Array(10), new Uint8Array(12), 2)).toBe(1);
  });
});

describe("stepStillCamera", () => {
  const STILL = 0, MOVING = MOTION.movedAbove + 0.1, FLICKER = (MOTION.stillBelow + MOTION.movedAbove) / 2;
  /** Feed readings every 100 ms; return the times it fired. */
  function run(readings: [from: number, to: number, ready: boolean, motion: number | null][]) {
    let s = STILL_CAMERA_START;
    const fired: number[] = [];
    for (const [from, to, ready, motion] of readings) {
      for (let t = from; t < to; t += 100) {
        const step = stepStillCamera(s, ready, motion, t);
        s = step.state;
        if (step.fire) fired.push(t);
      }
    }
    return fired;
  }

  it("fires once the view has been still and lined up for the hold time", () => {
    expect(run([[0, 1000, true, MOVING], [1000, 5000, true, STILL]])).toEqual([1000 + STILL_CAMERA.holdMs]);
  });

  it("photographs a view that stays still only once, however long it stays", () => {
    expect(run([[0, 60_000, true, STILL]])).toEqual([STILL_CAMERA.holdMs]);
  });

  it("waits for movement, then for stillness again, before the next photo", () => {
    // Layer placed, robot moves in for the next one, leaves, view settles.
    const back = 5000 + 2000;
    expect(run([[0, 5000, true, STILL], [5000, back, false, MOVING], [back, back + 3000, true, STILL]])).toEqual([
      STILL_CAMERA.holdMs,
      back + STILL_CAMERA.holdMs,
    ]);
  });

  it("doesn't re-arm on flicker below movedAbove", () => {
    expect(run([[0, 3000, true, STILL], [3000, 3500, true, FLICKER], [3500, 10_000, true, STILL]])).toEqual([STILL_CAMERA.holdMs]);
  });

  it("starts the hold again if anything moves or stops being lined up", () => {
    expect(run([[0, 800, true, STILL], [800, 900, true, MOVING], [900, 1700, true, STILL], [1700, 1800, false, STILL], [1800, 5000, true, STILL]])).toEqual([
      1800 + STILL_CAMERA.holdMs,
    ]);
  });

  it("doesn't fire before there are two frames to compare", () => {
    expect(run([[0, 5000, true, null]])).toEqual([]);
  });

  it("says what it is waiting for", () => {
    const ok = assessAim(good, "case").checks;
    const blurred = assessAim({ ...good, sharpness: 0 }, "case").checks;
    expect(stillCameraStatus(STILL_CAMERA_START, ok, MOVING)).toMatch(/movement to stop/);
    expect(stillCameraStatus(STILL_CAMERA_START, blurred, STILL)).toMatch(/not lined up yet.*blurred/);
    expect(stillCameraStatus(STILL_CAMERA_START, ok, STILL)).toMatch(/taking the photo/);
    expect(stillCameraStatus({ readySince: null, armed: false }, ok, STILL)).toMatch(/something moves/);
  });
});
