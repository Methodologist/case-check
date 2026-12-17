import { describe, expect, it } from "vitest";
import { AIM_LIMITS, assessAim, AUTO_CAPTURE, FIXED_CAMERA, FIXED_CAMERA_START, stepAutoCapture, stepFixedCamera, type AimReading } from "./aim";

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

  it("asks for the marker, and waits on the angle until it appears", () => {
    expect(state({ ...good, markers: [] })).toMatchObject({ marker: "fix", tilt: "waiting" });
    expect(assessAim({ ...good, markers: [] }, "case").ready).toBe(false);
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

  it("needs all four corner markers for a layer", () => {
    expect(state(good, "layer").marker).toBe("fix");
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
