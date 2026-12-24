import { describe, expect, it } from "vitest";
import type { Verdict } from "../results/types";
import type { LineCheck, LinePallet } from "./types";
import { buildStack, casesNamed, gridOf, hotspots as addUp, layerView, newestPhotos, readLayout } from "./stack";
import { footprint, hotspotScene, LAYER_H, layerHeight, layerZoneName, palletScene, zoneTone } from "./stack-scene";

const hotspots = (...args: Parameters<typeof newestPhotos>) => addUp(newestPhotos(...args));

let n = 0;
const check = (over: Partial<LineCheck>): LineCheck => ({
  id: `c${++n}`,
  kind: "layer",
  verdict: "pass",
  capturedAt: `2026-12-20T10:${String(n % 60).padStart(2, "0")}:00Z`,
  palletId: "p1",
  layer: 1,
  summary: "Alignment: all flush",
  findings: [],
  casesFound: 4,
  hasPhoto: true,
  hasOverlay: true,
  sample: false,
  details: {},
  ...over,
});

/** Four cases in a 2 x 2 block in the middle of a 4:3 photo. */
const grid = (v: (string | null)[] = ["pass", "pass", "pass", "pass"]) => ({
  aspect: 4 / 3,
  cases: [
    { x: 0.2, y: 0.2, w: 0.3, h: 0.3, v: v[0] },
    { x: 0.5, y: 0.2, w: 0.3, h: 0.3, v: v[1] },
    { x: 0.2, y: 0.5, w: 0.3, h: 0.3, v: v[2] },
    { x: 0.5, y: 0.5, w: 0.3, h: 0.3, v: v[3] },
  ],
});

const pallet = (id: string, flow: LinePallet["flow"] = "build"): LinePallet => ({
  id,
  label: id,
  flow,
  patternId: null,
  layersPlanned: 2,
  startedAt: "2026-12-20T09:00:00Z",
  finishedAt: null,
  archivedAt: null, size: null, sessionId: null,
});

describe("readLayout", () => {
  it("refuses a layout of the wrong shape instead of drawing nonsense", () => {
    expect(readLayout({ layout: { aspect: 1, cases: [{ x: 0, y: 0, w: -1, h: 1 }] } })).toBeNull();
    expect(readLayout({ layout: { aspect: 0, cases: [] } })).toBeNull();
    expect(readLayout({})).toBeNull();
    expect(readLayout({ layout: grid() })?.cases).toHaveLength(4);
  });
});

describe("casesNamed", () => {
  it("finds the case numbers a finding's text names", () => {
    expect(casesNamed("Cases 1 and 2 aren't flush: 9% of a case width")).toEqual(["1", "2"]);
    expect(casesNamed("Case 3's front sits 6.1° off the others")).toEqual(["3"]);
    expect(casesNamed("Cases 2-1 and 2-3 aren't flush: 9% of a case width")).toEqual(["2-1", "2-3"]);
    expect(casesNamed("Case 2-4 looks damaged")).toEqual(["2-4"]);
    expect(casesNamed("Slot 4: case missing")).toEqual([]);
  });
});

describe("layerView", () => {
  it("measured: scales the cases to fill the layer and pins each finding to its case", () => {
    const view = layerView(
      check({
        details: { layout: grid(["pass", "fail", "pass", "pass"]) },
        findings: [{ code: "case_shifted", verdict: "review", detail: "Cases 1 and 2 aren't flush: 5% of a case width (limit 4%)" }],
      }),
      1,
    );
    expect(view.placement).toBe("measured");
    expect(view.cases[0]).toMatchObject({ x: 0, y: 0, verdict: "review", title: "Case 1-1, layer 1" });
    expect(view.cases[0].w).toBeCloseTo(0.5);
    expect(view.cases[1].verdict).toBe("fail"); // its own verdict was already worse
    expect(view.cases[3]).toMatchObject({ verdict: "pass", reasons: [] });
    expect(view.unplaced).toEqual([]);
  });

  it("planned: a layer checked against the markers draws the pattern's slots and marks a missing case", () => {
    const view = layerView(
      check({
        details: { basis: "layer" },
        findings: [
          { code: "case_rotated", verdict: "fail", detail: "Slot 2: case turned 9.0° (limit 8°)", slot: 2 },
          { code: "case_missing", verdict: "fail", detail: "Slot 5: case missing", slot: 5 },
        ],
      }),
      1,
    );
    expect(view.placement).toBe("planned");
    expect(view.cases).toHaveLength(9);
    expect(view.cases.find((c) => c.label === "1-2")?.verdict).toBe("fail");
    expect(view.spots).toEqual([expect.objectContaining({ verdict: "fail", reason: "Slot 5: case missing" })]);
  });

  it("approximate: an older photo is one block, with problems marked where they were seen", () => {
    const view = layerView(
      check({
        verdict: "review",
        findings: [
          { code: "damage", verdict: "review", detail: "Case 2: damage model score 0.5", area: { x: 0.6, y: 0.1, w: 0.2, h: 0.2 } },
          { code: "case_shifted", verdict: "review", detail: "Cases 1 and 2 aren't flush" },
        ],
      }),
      2,
    );
    expect(view.placement).toBe("approximate");
    expect(view.cases).toEqual([expect.objectContaining({ x: 0, y: 0, w: 1, h: 1, verdict: "review", title: "Layer 2" })]);
    expect(view.spots).toHaveLength(1);
    expect(view.unplaced).toEqual(["Cases 1 and 2 aren't flush"]);
  });
});

describe("buildStack", () => {
  it("uses the newest photo of each layer and side, and leaves gaps for steps not taken", () => {
    const old = check({ layer: 1, verdict: "fail", capturedAt: "2026-12-20T09:00:00Z" });
    const retake = check({ layer: 1, verdict: "pass", capturedAt: "2026-12-20T09:10:00Z" });
    const front = check({ kind: "pallet", layer: null, details: { side: "front" } });
    const loose = check({ kind: "pallet", layer: null });
    const model = buildStack({ layersPlanned: 3 }, [old, retake, front, loose]);
    expect(model.layers.map((l) => l?.checkId ?? null)).toEqual([retake.id, null, null]);
    expect(model.sides.front?.checkId).toBe(front.id);
    expect(model.sides.back).toBeNull();
    expect(model.unsortedSides).toBe(1);
  });
});

describe("palletScene", () => {
  it("draws the pallet, every case, a ghost for a layer with no photo, and a band per side", () => {
    const model = buildStack({ layersPlanned: 2 }, [check({ layer: 1, details: { layout: grid() } })]);
    const scene = palletScene(model);
    expect(scene.boxes.filter((b) => b.id.startsWith("L1c"))).toHaveLength(4);
    expect(scene.boxes.find((b) => b.id === "L2")?.tone).toBe("empty");
    expect(scene.boxes.filter((b) => b.id.startsWith("band-")).map((b) => b.tone)).toEqual(["empty", "empty", "empty", "empty"]);
    // The layer keeps the shape the camera saw: the four cases cover 0.8 x 0.6 of a 4:3 photo's
    // height units, so it is 4:3, not stretched to a 48 x 40 pallet.
    const pallet = scene.boxes.find((b) => b.id === "pallet")!;
    expect(pallet.sx / pallet.sz).toBeCloseTo(4 / 3);
    // Every case sits on the pallet, inside its footprint.
    for (const b of scene.boxes.filter((k) => k.id.startsWith("L1c"))) {
      expect(Math.abs(b.x) + b.sx / 2).toBeLessThanOrEqual(pallet.sx / 2 + 1e-9);
      expect(Math.abs(b.z) + b.sz / 2).toBeLessThanOrEqual(pallet.sz / 2 + 1e-9);
    }
  });

  it("shows each case's saved code, and ties findings to cases by it", () => {
    // Layer 2's photo listed its cases in its own order, each saved with its code; case 2-2 (back
    // right) is missing, so there is no 2-2 and front left is still 2-3.
    const g = grid();
    const named = { ...g, cases: [{ ...g.cases[3], name: "2-4" }, { ...g.cases[0], name: "2-1" }, { ...g.cases[2], name: "2-3" }] };
    const findings = [{ code: "case_shifted" as const, verdict: "fail" as const, detail: "Cases 2-3 and 2-4 aren't flush: 9% of a case width" }];
    const model = buildStack({ layersPlanned: 2 }, [check({ layer: 2, details: { layout: named }, findings })]);
    const cases = model.layers[1]!.cases;
    expect(cases.map((c) => c.label)).toEqual(["2-4", "2-1", "2-3"]);
    expect(cases.find((c) => c.label === "2-3")).toMatchObject({ verdict: "fail", title: "Case 2-3, layer 2" });
    expect(cases.find((c) => c.label === "2-1")?.verdict).toBe("pass");
    expect(model.layers[1]!.unplaced).toEqual([]);
  });

  it("keeps an older photo's own numbers, after its layer's", () => {
    const findings = [{ code: "case_rotated" as const, verdict: "review" as const, detail: "Case 4's front sits 6.1° off the others" }];
    const model = buildStack({ layersPlanned: 2 }, [check({ layer: 2, details: { layout: grid() }, findings })]);
    expect(model.layers[1]!.cases.map((c) => c.label)).toEqual(["2-1", "2-2", "2-3", "2-4"]);
    expect(model.layers[1]!.cases[3].verdict).toBe("review");
  });

  it("codes each case by layer and number, and labels problem-map positions with their share", () => {
    const scene = palletScene(buildStack({ layersPlanned: 1 }, [check({ layer: 1, details: { layout: grid() } })]));
    expect(scene.boxes.filter((b) => b.id.startsWith("L1c")).map((b) => b.label)).toEqual(["1-1", "1-2", "1-3", "1-4"]);
    expect(scene.boxes.find((b) => b.id === "pallet")?.label).toBeUndefined();
    const h = hotspots([pallet("A")], [check({ palletId: "A", layer: 1, details: { layout: grid(["fail", "pass", "pass", "pass"]) } })]);
    const zones = hotspotScene(h).boxes.filter((b) => b.id.startsWith("L1z"));
    expect(zones.map((b) => b.label)).toEqual(["1-1 · 100%", "1-2", "1-3", "1-4"]);
  });

  it("names each camera angle beside the stack, with how it went", () => {
    const back = check({ kind: "pallet", layer: null, verdict: "fail", details: { side: "back", layout: grid() } });
    const scene = palletScene(buildStack({ layersPlanned: 2 }, [check({ layer: 1, details: { layout: grid() } }), back]));
    const notes = Object.fromEntries(scene.tags.map((t) => [t.text, t.note]));
    expect(notes).toEqual({ Top: "1 of 2 layers", Front: "No photo", Right: "No photo", Back: "Fail", Left: "No photo" });
    // Each side's name sits on the floor outside its own side; the top's above the stack.
    const wood = scene.boxes.find((b) => b.id === "pallet")!;
    const at = (t: string) => scene.tags.find((k) => k.text === t)!;
    expect(at("Front").z).toBeGreaterThan(wood.sz / 2);
    expect(at("Back").z).toBeLessThan(-wood.sz / 2);
    expect(at("Right").x).toBeGreaterThan(wood.sx / 2);
    expect(at("Left").x).toBeLessThan(-wood.sx / 2);
    expect(at("Top").y).toBeGreaterThan(scene.height);

    const h = hotspots([pallet("A")], [...[1, 2].map((layer) => check({ palletId: "A", layer, details: { layout: grid() } })), { ...back, palletId: "A" }]);
    expect(Object.fromEntries(hotspotScene(h).tags.map((t) => [t.text, t.note]))).toEqual({
      Top: "No problems",
      Front: "Not captured",
      Right: "Not captured",
      Back: "1 of 1 flagged",
      Left: "Not captured",
    });
  });

  it("marks a side photo's problem cases on that side", () => {
    const back = check({ kind: "pallet", layer: null, verdict: "fail", details: { side: "back", layout: grid(["pass", "fail", "pass", "pass"]) } });
    const scene = palletScene(buildStack({ layersPlanned: 2 }, [back]));
    const marks = scene.boxes.filter((b) => b.id.startsWith("backm"));
    expect(marks).toHaveLength(1);
    const pallet = scene.boxes.find((b) => b.id === "pallet")!;
    expect(marks[0].z).toBeLessThan(-pallet.sz / 2); // just behind the back side
    expect(scene.boxes.find((b) => b.id === "band-back")?.tone).toBe("fail");
  });
});

describe("hotspots", () => {
  it("counts how often each case position of each layer had a problem, the newest photo per pallet and layer", () => {
    // Pallet A: the back-left case of layer 1 failed. Pallet B: all passed, after a failed first try.
    const checks = [
      check({ palletId: "A", layer: 1, details: { layout: grid(["fail", "pass", "pass", "pass"]) } }),
      check({ palletId: "B", layer: 1, verdict: "fail", capturedAt: "2026-12-20T08:00:00Z", details: { layout: grid(["fail", "fail", "fail", "fail"]) } }),
      check({ palletId: "B", layer: 1, capturedAt: "2026-12-20T08:30:00Z", details: { layout: grid() } }),
    ];
    const h = hotspots([pallet("A"), pallet("B")], checks);
    expect(h.pallets).toBe(2);
    expect(h.layers[0].photos).toBe(2);
    // Four cases in a square: the grid is the 2 x 2 the camera found, not a made-up 3 x 3.
    expect(h.layers[0].grid).toBe("own");
    expect(h.layers[0].zones.map((r) => r.length)).toEqual([2, 2]);
    expect(h.layers[0].zones[0][0]).toEqual({ checks: 2, problems: 1, fails: 1 }); // back left
    expect(h.layers[0].zones[1][1]).toEqual({ checks: 2, problems: 0, fails: 0 });
    expect(h.aspect).toBeCloseTo(4 / 3);
    expect(zoneTone(h.layers[0].zones[0][0])).toBe("fail"); // 1 of 2 is over the 25% line
  });

  it("filters by flow and adds up sides by their zones", () => {
    const checks = [
      check({ palletId: "A", kind: "pallet", layer: null, details: { side: "left", layout: grid(["pass", "review", "pass", "pass"]) } }),
      check({ palletId: "C", kind: "pallet", layer: null, details: { side: "left", layout: grid(["fail", "pass", "pass", "pass"]) } }),
    ];
    const h = hotspots([pallet("A"), pallet("C", "breakdown")], checks, "build");
    expect(h.sides.left.photos).toBe(1);
    expect(h.sides.left.zones[0][1]).toEqual({ checks: 1, problems: 1, fails: 0 }); // top right
  });

  it("leaves out a photo that couldn't place its cases, and uses 3 x 3 only when nothing anywhere could", () => {
    const old = check({ palletId: "A", layer: 1, verdict: "review", findings: [{ code: "damage", verdict: "review", detail: "Case 1: damage", area: { x: 0, y: 0, w: 0.2, h: 0.2 } }] });
    const h = hotspots([pallet("A")], [old]);
    expect(h.layers[0]).toMatchObject({ grid: "none", photos: 1, unplaced: 1 });
    expect(h.layers[0].zones.map((r) => r.length)).toEqual([3, 3, 3]);
    expect(h.layers[0].zones.flat().every((z) => z.checks === 0)).toBe(true); // grey: nothing placed
    expect(h.aspect).toBeNull();
  });

  it("a layer with no usable photo takes the other layers' grid, grey", () => {
    const h = hotspots([pallet("A")], [check({ palletId: "A", layer: 1, details: { layout: grid() } }), check({ palletId: "A", layer: 2 })]);
    expect(h.layers[1]).toMatchObject({ grid: "borrowed", unplaced: 1 });
    expect(h.layers[1].zones.map((r) => r.length)).toEqual([2, 2]);
    expect(zoneTone(h.layers[1].zones[0][0])).toBe("none");
  });

  it("draws only the real cases, each with what any photo of it found", () => {
    const front = check({ palletId: "A", kind: "pallet", layer: null, verdict: "fail", details: { side: "front", layout: grid(["fail", "pass", "pass", "pass"]) } });
    const h = hotspots([pallet("A")], [...[1, 2].map((layer) => check({ palletId: "A", layer, details: { layout: grid() } })), front]);
    expect(h.sides.front.grid).toBe("own");
    expect(h.sides.back).toMatchObject({ grid: "borrowed", photos: 0 });
    expect(h.sides.back.zones.map((r) => r.length)).toEqual([2, 2]);
    // Left and right: one row per layer, as wide as the layers are deep (2 rows of cases).
    expect(h.sides.left.zones.map((r) => r.length)).toEqual([2, 2]);
    const scene = hotspotScene(h);
    // Nothing but the pallet, its eight cases, the sheet under layer 2 and a band per side along the base: no panels laid over them.
    expect(scene.boxes).toHaveLength(14);
    expect(scene.boxes.filter((b) => b.id.startsWith("band-")).map((b) => [b.id, b.tone])).toEqual([
      ["band-front", "fail"],
      ["band-right", "empty"],
      ["band-back", "empty"],
      ["band-left", "empty"],
    ]);
    expect(scene.tags.find((t) => t.text === "Back")?.note).toBe("Not captured");
    // Top left on the front photo is the front left case of layer 2.
    expect(scene.boxes.filter((b) => b.id.startsWith("L") && !b.id.endsWith("-sheet") && b.tone !== "pass").map((b) => [b.id, b.tone, b.label])).toEqual([["L2z1-0", "fail", "2-3 · 100%"]]);
  });

  it("shows a size with one pallet just as that pallet looks, and several as their average", () => {
    const session = (palletId: string, vs: (Verdict | null)[]) => check({ palletId, layer: 1, details: { layout: grid(vs) } });
    const tones = (scene: ReturnType<typeof palletScene>, id: string) => scene.boxes.filter((b) => b.id.startsWith(id)).map((b) => b.tone);
    const one = session("A", ["fail", "review", "pass", null]);
    const mine = tones(palletScene(buildStack({ layersPlanned: 1 }, [one])), "L1c");
    expect(mine).toEqual(["fail", "review", "pass", "none"]);
    expect(tones(hotspotScene(hotspots([pallet("A")], [one])), "L1z")).toEqual(mine);

    const ids = ["A", "B", "C", "D", "E"];
    const five = hotspotScene(hotspots(ids.map((id) => pallet(id)), [one, session("B", ["fail", "pass", "pass", "pass"]), ...ids.slice(2).map((id) => session(id, ["pass", "pass", "pass", "pass"]))]));
    expect(five.boxes.filter((b) => b.id.startsWith("L1z")).map((b) => [b.tone, b.label, b.pick?.status])).toEqual([
      ["fail", "1-1 · 40%", "2 of 5 pallets (40%)"],
      ["review", "1-2 · 20%", "1 of 5 pallets (20%)"],
      ["pass", "1-3", "0 of 5 pallets (0%)"],
      ["pass", "1-4", "0 of 4 pallets (0%)"],
    ]);
  });

  it("leaves archived pallets out entirely", () => {
    const checks = [
      check({ palletId: "A", layer: 1, details: { layout: grid(["fail", "pass", "pass", "pass"]) } }),
      check({ palletId: "B", layer: 1, details: { layout: grid() } }),
    ];
    const h = hotspots([{ ...pallet("A"), archivedAt: "2026-12-21T00:00:00Z" }, pallet("B")], checks);
    expect(h.pallets).toBe(1);
    expect(h.layers[0].photos).toBe(1);
    expect(h.layers[0].zones[0][0]).toEqual({ checks: 1, problems: 0, fails: 0 });
  });

  it("names positions the way people say them", () => {
    expect(layerZoneName(0, 0, 2, 2)).toBe("back left");
    expect(layerZoneName(1, 1, 2, 2)).toBe("front right");
    expect(layerZoneName(2, 1)).toBe("front middle");
    expect(layerZoneName(1, 1)).toBe("middle");
    expect(layerZoneName(0, 1, 1, 2)).toBe("right");
  });
});

describe("gridOf and footprint", () => {
  it("finds the rows and columns the cases sit in", () => {
    expect(gridOf(grid().cases)).toEqual({ rows: 2, cols: 2 });
    const row = [0, 1, 2].map((i) => ({ x: i * 0.3, y: 0.4, w: 0.28, h: 0.2 }));
    expect(gridOf(row)).toEqual({ rows: 1, cols: 3 });
    // Cases a little out of line still count as one row.
    expect(gridOf([{ x: 0, y: 0.4, w: 0.3, h: 0.3 }, { x: 0.3, y: 0.45, w: 0.3, h: 0.3 }])).toEqual({ rows: 1, cols: 2 });
  });

  it("keeps the photographed shape, and a 48 x 40 pallet when nothing was measured", () => {
    expect(footprint(null)).toEqual({ L: 1.219, W: 1.016 });
    const tall = footprint(0.5);
    expect(tall.L / tall.W).toBeCloseTo(0.5);
  });
});

/** A rows x cols block of cases, each cw x ch (any unit), as a square photo saves it. */
function block(rows: number, cols: number, cw: number, ch: number) {
  const k = 0.8 / Math.max(cols * cw, rows * ch);
  const cases = Array.from({ length: rows * cols }, (_, i) => ({ x: 0.1 + (i % cols) * cw * k, y: 0.1 + Math.floor(i / cols) * ch * k, w: cw * k, h: ch * k, v: "pass" }));
  return { aspect: 1, cases };
}

describe("layerHeight", () => {
  // Cases 6 x 11.25 in from above, standing 8.75 in tall: a 3 x 3 x 3 pallet of them.
  const layers = [1, 2, 3].map((layer) => check({ layer, details: { layout: block(3, 3, 6, 11.25) } }));
  const side = (face: string, layout: ReturnType<typeof block>) => check({ kind: "pallet", layer: null, details: { side: face, layout } });

  it("measures the cases' height from the side photos, so they keep their real shape", () => {
    const stack = buildStack({ layersPlanned: 3 }, [...layers, side("front", block(3, 3, 6, 8.75)), side("right", block(3, 3, 11.25, 8.75))]);
    const scene = palletScene(stack);
    const box = scene.boxes.find((b) => b.id === "L1c0")!;
    // Drawn 6 wide, 11.25 deep and 8.75 tall, give or take the space left between boxes.
    const across = scene.boxes.find((b) => b.id === "pallet")!.sx / 3;
    expect(scene.layerH).toBeCloseTo((across * 8.75) / 6, 3);
    expect(box.sy).toBeCloseTo(scene.layerH - 0.014, 6);
    expect(scene.heightNote).toBe("Case height measured from the front and right side photos.");
    expect(scene.boxes.find((b) => b.id === "L3c0")!.y).toBeCloseTo(0.14 + 2.5 * scene.layerH, 6);
  });

  it("keeps the standard height when the side photos disagree, as photos of the tops taken from above do", () => {
    // Standing over the stack, each "side" photo shows the same tops at a quarter turn: 11.25 wide, 6 tall.
    const fromAbove = buildStack({ layersPlanned: 3 }, [...layers, side("front", block(3, 3, 11.25, 6)), side("right", block(3, 3, 11.25, 6))]);
    const h = layerHeight(fromAbove, footprint(layerView(layers[0], 1).aspect));
    expect(h.measured).toBe(false);
    expect(h.layerH).toBe(LAYER_H);
    expect(h.note).toMatch(/side photos disagree .* 1\.9 times as tall/);
    expect(h.note).toMatch(/from beside the stack/);
  });

  it("doesn't use a side photo showing another number of rows than the pallet has layers", () => {
    const stack = buildStack({ layersPlanned: 3 }, [...layers, side("front", block(2, 3, 6, 8.75))]);
    const h = layerHeight(stack, footprint(layerView(layers[0], 1).aspect));
    expect(h.layerH).toBe(LAYER_H);
    expect(h.note).toMatch(/front photo shows 2 rows of cases, the pallet has 3 layers/);
  });

  it("says the height is a guess when no side photo was saved", () => {
    const scene = palletScene(buildStack({ layersPlanned: 3 }, layers));
    expect(scene.layerH).toBe(LAYER_H);
    expect(scene.heightNote).toMatch(/standard guess: no side photo/);
  });
});
