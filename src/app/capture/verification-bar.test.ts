import { describe, expect, it } from "vitest";
import type { LinePallet } from "@/lib/records/types";
import { resumeRun, startRun, stepSaved } from "./verification-bar";

const pallet: LinePallet = { id: "p1", label: "OUT-1", flow: "build", patternId: null, layersPlanned: 2, startedAt: "2026-12-20T09:00:00Z", finishedAt: null, archivedAt: null, size: null, sessionId: null };

describe("the guided sequence on the camera page", () => {
  it("moves to the next step when the current step's photo is saved", () => {
    let run = startRun(pallet, 2, 1);
    expect(run.steps).toHaveLength(6);
    run = stepSaved(run, 1, 0, "a", "pass")!;
    expect(run.at).toBe(1);
    expect(run.done[0]).toEqual({ id: "a", verdict: "pass" });
  });

  it("ignores a photo from an earlier run", () => {
    const run = startRun(pallet, 2, 2);
    expect(stepSaved(run, 1, 0, "a", "pass")).toBe(run);
  });

  it("a retake of an earlier step replaces it without jumping back", () => {
    let run = startRun(pallet, 2, 1);
    run = stepSaved(run, 1, 0, "a", "fail")!;
    run = stepSaved(run, 1, 1, "b", "pass")!;
    run = { ...run, at: 0 }; // went back to retake layer 1
    run = stepSaved(run, 1, 0, "c", "pass")!;
    expect(run.done[0]).toEqual({ id: "c", verdict: "pass" });
    expect(run.at).toBe(2); // skips layer 2, already done
  });

  it("ends after the last step", () => {
    let run = startRun(pallet, 1, 1);
    for (let i = 0; i < run.steps.length; i++) run = stepSaved(run, 1, i, `s${i}`, "pass")!;
    expect(run.at).toBe(run.steps.length);
  });
});

describe("carrying on a pallet that already has photos", () => {
  const saved = (id: string, at: string, step: { layer: number } | { side: string }, verdict: "pass" | "review" | "fail" = "pass") =>
    "layer" in step
      ? { id, kind: "layer" as const, layer: step.layer, verdict, capturedAt: at, details: {} }
      : { id, kind: "pallet" as const, layer: null, verdict, capturedAt: at, details: { side: step.side } };

  it("carries on at the first step without a photo, not layer 1", () => {
    const run = resumeRun(pallet, 2, 7, [saved("a", "2026-12-20T09:01:00Z", { layer: 1 }), saved("b", "2026-12-20T09:02:00Z", { layer: 2 })]);
    expect(run.run).toBe(7);
    expect(run.at).toBe(2); // the front
    expect(run.steps[run.at]).toEqual({ kind: "pallet", face: "front" });
    expect(run.done.slice(0, 2)).toEqual([
      { id: "a", verdict: "pass" },
      { id: "b", verdict: "pass" },
    ]);
  });

  it("a pallet with every photo taken is finished, and waits to be moved on", () => {
    const sides = ["front", "right", "back", "left"].map((side, i) => saved(`s${i}`, `2026-12-20T09:1${i}:00Z`, { side }));
    const run = resumeRun(pallet, 2, 1, [saved("a", "2026-12-20T09:01:00Z", { layer: 1 }), saved("b", "2026-12-20T09:02:00Z", { layer: 2 }), ...sides]);
    expect(run.at).toBe(run.steps.length);
    expect(run.resumed).toBe(true);
  });

  it("takes the newest photo of a step that was retaken", () => {
    const run = resumeRun(pallet, 2, 1, [saved("old", "2026-12-20T09:01:00Z", { layer: 1 }, "fail"), saved("new", "2026-12-20T09:05:00Z", { layer: 1 })]);
    expect(run.done[0]).toEqual({ id: "new", verdict: "pass" });
  });

  it("a photo taken after carrying on counts down to the next pallet again", () => {
    let run = resumeRun(pallet, 1, 1, [saved("a", "2026-12-20T09:01:00Z", { layer: 1 })]);
    run = stepSaved(run, 1, run.at, "f", "pass")!;
    expect(run.resumed).toBeUndefined();
  });

  it("a pallet with no photos starts at the first step", () => {
    const run = resumeRun(pallet, 2, 1, []);
    expect(run.at).toBe(0);
    expect(run.done.every((d) => d === null)).toBe(true);
  });
});
