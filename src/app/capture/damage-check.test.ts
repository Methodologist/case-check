import { describe, expect, it } from "vitest";
import type { Box } from "@/lib/vision/carton-seg";
import type { Carton, CartonResult, DamageRun } from "@/lib/vision/carton-model";
import { checkDamage } from "./damage-check";

const INSIDE: Box = [100, 100, 400, 300];
const CUT_OFF: Box = [0, 100, 300, 300]; // touches the photo's left edge

const carton = (box: Box, score: number | null): Carton => ({
  box,
  score: 0.9,
  mask: new Uint8Array(4),
  outline: { points: [], areaPx: 0 },
  edge: null,
  faces: null,
  frontEdge: null,
  damage:
    score === null
      ? null
      : { score, lowest: score, cam: new Float32Array(49), camSize: 7, crop: { x: 76, y: 84, w: 348, h: 232 }, fit: { scale: 0.64, padX: 0, padY: 38 } },
});

const result = (cartons: Carton[], damage: DamageRun = { status: "ran", model: "damage-test", ms: 40 }): CartonResult => ({
  model: "carton-seg-v1",
  width: 1000,
  height: 800,
  letterbox: { scale: 0.64, padX: 0, padY: 64, width: 640, height: 512 },
  maskSize: { width: 160, height: 160 },
  cartons,
  ms: 900,
  damage,
});

describe("checkDamage", () => {
  it("passes when every case is judged intact", () => {
    const { damage } = checkDamage(result([carton(INSIDE, 0.1), carton(INSIDE, 0.2)]), null, []);
    expect(damage?.verdict).toBe("pass");
    expect(damage?.cases).toEqual(["pass", "pass"]);
  });

  it("fails on a case over the reject line", () => {
    const { damage } = checkDamage(result([carton(INSIDE, 0.1), carton(INSIDE, 0.9)]), null, []);
    expect(damage?.verdict).toBe("fail");
    expect(damage?.findings).toHaveLength(1);
  });

  it("names a flagged case by its code", () => {
    const { damage } = checkDamage(result([carton(INSIDE, 0.1), carton(INSIDE, 0.9)]), null, [], (i) => `3-${i + 2}`);
    expect(damage?.findings[0].detail).toMatch(/^Case 3-3\b/);
  });

  it("keeps a passing photo at review when a case was cut off", () => {
    const { damage } = checkDamage(result([carton(INSIDE, 0.1), carton(CUT_OFF, 0.95)]), null, []);
    expect(damage?.verdict).toBe("review");
    expect(damage?.cases).toEqual(["pass", null]);
    expect(damage?.findings).toEqual([]); // the cut-off case's score isn't a finding
  });

  it("asks for a look when cases were found but none could be judged", () => {
    const { damage } = checkDamage(result([carton(CUT_OFF, 0.1), carton(INSIDE, null)]), null, []);
    expect(damage?.verdict).toBe("review");
    expect(damage?.summary).toMatch(/^Damage: not checked\./);
    expect(damage?.summary).toContain("1 case too small");
    expect(damage?.summary).toContain("1 case cut off");
  });

  it("doesn't judge a case joined from two outlines", () => {
    // joinCartons leaves damage null; the reason is the join, not the size.
    const { damage } = checkDamage(result([carton(INSIDE, 0.1), carton(INSIDE, null)]), null, [1]);
    expect(damage?.verdict).toBe("review");
    expect(damage?.cases).toEqual(["pass", null]);
    expect(damage?.summary).toContain("1 case outlined in two pieces, so not checked");
    expect(damage?.summary).not.toContain("too small");
  });

  it("explains a damage check that didn't run instead of judging", () => {
    const failed = checkDamage(result([carton(INSIDE, null)], { status: "error", message: "out of memory" }), null, []);
    expect(failed).toEqual({ damage: null, damageNote: "The damage check failed: out of memory" });
    expect(checkDamage(result([carton(INSIDE, null)], { status: "missing" }), null, []).damage).toBeNull();
    expect(checkDamage(result([], { status: "skipped" }), null, [])).toEqual({ damage: null, damageNote: null });
  });
});
