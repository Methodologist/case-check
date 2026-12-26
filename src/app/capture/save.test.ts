import { describe, expect, it } from "vitest";
import { savedCheckInput } from "@/lib/checks/saved";
import type { Carton, CartonResult } from "@/lib/vision/carton-model";
import type { DamageCheck, Orientation, PhotoCheck } from "./photo-check";
import { focusOfCheck } from "@/lib/checks/focus";
import { layoutOf, savedFindings, toSavedInput } from "./save";

const carton = (score: number | null): Carton => ({
  box: [100, 100, 400, 300],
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

const result = (cartons: Carton[]): CartonResult => ({
  model: "carton-seg-v1",
  width: 1000,
  height: 800,
  letterbox: { scale: 0.64, padX: 0, padY: 64, width: 640, height: 512 },
  maskSize: { width: 160, height: 160 },
  cartons,
  ms: 900,
  damage: { status: "ran", model: "damage-test", ms: 40 },
});

const orientation: Orientation = {
  basis: "relative",
  verdict: "pass",
  summary: "Alignment: all flush and square to each other",
  findings: [],
  marks: [],
  planned: [],
  gaps: [],
};

const damage: DamageCheck = {
  verdict: "fail",
  summary: "Damage: 2 cases checked; 1 may be damaged (2)",
  findings: [{ code: "damage", verdict: "fail", detail: "Case 2: damage model score 0.81 (review above 0.35, reject above 0.7)", area: { x: 0.1, y: 0.125, w: 0.3, h: 0.25 } }],
  cases: ["pass", "fail"],
};

const check = (over: Partial<PhotoCheck>): PhotoCheck => ({
  result: result([carton(0.1), carton(0.81)]),
  markers: [],
  sharpness: 120,
  measured: -1,
  measurement: null,
  markerMm: 50,
  note: null,
  orientation,
  orientationNote: null,
  ignored: [],
  damage,
  damageNote: null,
  ...over,
});

const shot = { kind: "pallet" as const, layer: null, takenAt: "2026-12-14T22:00:00.000Z", auto: false };
const photo = { width: 1000, height: 800 };

describe("toSavedInput", () => {
  it("saves both checks: the worst verdict, every finding, each check's own result", () => {
    const saved = toSavedInput(shot, check({}), photo);
    expect(saved.verdict).toBe("fail");
    expect(saved.findings.map((f) => f.code)).toEqual(["damage"]);
    expect(saved.summary).toBe("Alignment: all flush and square to each other. Damage: 2 cases checked; 1 may be damaged (2)");
    expect(saved.details.checks).toEqual({ alignment: "pass", damage: "fail" });
    expect(saved.details.damageScores).toEqual([0.1, 0.81]);
    expect(saved.details.damageModel).toBe("damage-test");
    expect(savedCheckInput.safeParse(saved).success).toBe(true);
  });

  it("goes by the check that ran when the other didn't", () => {
    const saved = toSavedInput(shot, check({ orientation: null, damage: { ...damage, verdict: "pass", findings: [] } }), photo);
    expect(saved.verdict).toBe("pass");
    expect(saved.details.checks).toEqual({ alignment: null, damage: "pass" });
  });

  it("asks for a look when the damage check failed, even if alignment passed", () => {
    const saved = toSavedInput(shot, check({ damage: null, damageNote: "The damage check failed: out of memory" }), photo);
    expect(saved.verdict).toBe("review");
    expect(saved.details.checks).toEqual({ alignment: "pass", damage: null });
  });

  it("saves damage scores only for cases the damage check judged", () => {
    const saved = toSavedInput(shot, check({ damage: { ...damage, cases: [null, "fail"] } }), photo);
    expect(saved.details.damageScores).toEqual([null, 0.81]);
  });

  it("asks for a look when neither check ran", () => {
    const saved = toSavedInput(shot, check({ orientation: null, damage: null, damageNote: "The damage model isn't on this server." }), photo);
    expect(saved.verdict).toBe("review");
    expect(saved.summary).toBe("2 cases found; neither the alignment nor the damage check ran.");
    expect(savedCheckInput.safeParse(saved).success).toBe(true);
  });
});

describe("layoutOf (saved with each check for the 3D view)", () => {
  it("saves every case's place in the photo and its verdict, in photo order", () => {
    const saved = toSavedInput(shot, check({}), photo);
    expect(saved.details.layout).toEqual({
      aspect: 1.25,
      cases: [
        { x: 0.1, y: 0.125, w: 0.3, h: 0.25, v: "pass" },
        { x: 0.1, y: 0.125, w: 0.3, h: 0.25, v: "fail" },
      ],
    });
  });

  it("takes the worse of the alignment mark and the damage verdict, and keeps the slot", () => {
    const layered: Orientation = {
      ...orientation,
      basis: "layer",
      marks: [{ index: 0, corners: [], axis: [{ x: 0, y: 0 }, { x: 1, y: 0 }], center: { x: 0, y: 0 }, verdict: "review", text: "Slot 7: turned 5.0°" }],
    };
    const saved = toSavedInput({ ...shot, kind: "layer", layer: 2 }, check({ orientation: layered }), photo);
    const cases = (saved.details.layout as { cases: { v: string; slot?: number }[] }).cases;
    expect(cases[0]).toMatchObject({ v: "review", slot: 7 });
    expect(cases[1].v).toBe("fail");
  });

  it("saves each case's code with it", () => {
    const saved = toSavedInput({ ...shot, kind: "layer", layer: 2 }, check({ names: ["2-1", "2-3"] }), photo);
    const cases = (saved.details.layout as { cases: { name?: string }[] }).cases;
    expect(cases.map((c) => c.name)).toEqual(["2-1", "2-3"]);
  });

  it("saves the side only for a side photo taken as a step", () => {
    expect(toSavedInput({ ...shot, side: "back" }, check({}), photo).details.side).toBe("back");
    expect(toSavedInput(shot, check({}), photo).details.side).toBeUndefined();
    expect(toSavedInput({ ...shot, kind: "layer", layer: 1, side: "back" }, check({}), photo).details.side).toBeUndefined();
  });

  it("saves no layout when no case was found", () => {
    expect(toSavedInput(shot, check({ result: result([]), damage: null }), photo).details.layout).toBeNull();
  });
});

describe("the window the code list is drawn in", () => {
  it("is the one the saved pages frame the picture on", () => {
    expect(focusOfCheck({ layout: layoutOf(check({})) }, savedFindings(check({})))).not.toBeNull();
    for (const c of [check({}), check({ orientation: null }), check({ damage: null }), check({ result: result([]), damage: null })]) {
      const saved = toSavedInput(shot, c, photo);
      expect(focusOfCheck({ layout: layoutOf(c) }, savedFindings(c))).toEqual(focusOfCheck(saved.details, saved.findings));
    }
  });
});
