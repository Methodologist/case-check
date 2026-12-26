import { describe, expect, it } from "vitest";
import type { Finding } from "../results/types";
import { flowsByRecent, palletSizes, palletsBySize, palletTypes as grouped } from "./pallet-types";
import { hotspotScene } from "./stack-scene";
import type { LineCheck, LinePallet } from "./types";

const palletTypes = (...args: Parameters<typeof grouped>) => grouped(...args).types;

let n = 0;
const check = (over: Partial<LineCheck>): LineCheck => ({
  id: `c${++n}`,
  kind: "layer",
  verdict: "pass",
  // A minute after the one before, so the newest check is always the last made.
  capturedAt: new Date(Date.UTC(2026, 11, 20, 10) + n * 60_000).toISOString(),
  palletId: "A",
  layer: 1,
  summary: "",
  findings: [],
  casesFound: 4,
  hasPhoto: true,
  hasOverlay: true,
  sample: false,
  details: {},
  ...over,
});

const pallet = (id: string, label: string, over: Partial<LinePallet> = {}): LinePallet => ({
  id,
  label,
  flow: "build",
  patternId: null,
  layersPlanned: 2,
  startedAt: "2026-12-20T09:00:00Z",
  finishedAt: null,
  archivedAt: null, size: null, sessionId: null,
  ...over,
});

/** A layer of cols x rows cases; `bad` is the index (reading order) of a failed case. */
const layer = (cols: number, rows: number, bad = -1) => ({
  layout: {
    aspect: 1,
    cases: Array.from({ length: cols * rows }, (_, i) => ({
      x: (i % cols) / cols,
      y: Math.floor(i / cols) / rows,
      w: 1 / cols,
      h: 1 / rows,
      v: i === bad ? "fail" : "pass",
    })),
  },
});
const shifted: Finding = { code: "case_shifted", verdict: "fail", detail: "A gap" };

describe("flowsByRecent", () => {
  const FLOWS = ["build", "breakdown"] as const;
  const at = (h: number) => `2026-12-25T${String(h).padStart(2, "0")}:00:00Z`;
  const built = pallet("A", "Built", { startedAt: at(8) });
  const broken = pallet("B", "Broken", { flow: "breakdown", startedAt: at(9) });

  it("puts the kind of cell with the newest photo first", () => {
    expect(flowsByRecent(FLOWS, [built, broken], [check({ palletId: "A", capturedAt: at(12) }), check({ palletId: "B", capturedAt: at(10) })])).toEqual(["build", "breakdown"]);
    expect(flowsByRecent(FLOWS, [built, broken], [check({ palletId: "A", capturedAt: at(10) }), check({ palletId: "B", capturedAt: at(12) })])).toEqual(["breakdown", "build"]);
  });
  it("counts a pallet just started, before its first photo", () => {
    const fresh = pallet("C", "Fresh", { flow: "breakdown", startedAt: at(13) });
    expect(flowsByRecent(FLOWS, [built, broken, fresh], [check({ palletId: "A", capturedAt: at(12) })])).toEqual(["breakdown", "build"]);
  });
  it("lists only kinds that have pallets, and doesn't let archived ones make a kind recent", () => {
    expect(flowsByRecent(FLOWS, [built], [])).toEqual(["build"]);
    const old = pallet("D", "Old", { flow: "breakdown", startedAt: at(20), archivedAt: at(21) });
    expect(flowsByRecent(FLOWS, [built, old], [check({ palletId: "D", capturedAt: at(22) })])).toEqual(["build", "breakdown"]);
  });
});

describe("palletTypes", () => {
  it("gives each layout its own map and numbers, across saved pallets and sessions", () => {
    const pallets = [pallet("A", "Cereal-1220-0900"), pallet("B", "Cereal-1220-1000"), pallet("C", "Soup-1220-1100"), pallet("D", "Paper-1220-1200")];
    const types = palletTypes(pallets, [
      check({ palletId: "A", details: layer(2, 2, 3), verdict: "fail", findings: [shifted] }),
      check({ palletId: "B", details: layer(2, 2, 3), verdict: "fail", findings: [{ code: "damage", verdict: "fail", detail: "Torn" }] }),
      check({ palletId: "C", details: layer(2, 2) }),
      check({ palletId: "D", details: layer(3, 2) }),
    ]);
    // The 3 x 2 pallet's photo is the newest, so its size comes first.
    expect(types.map((t) => [t.key, t.pallets, t.photos])).toEqual([
      ["3x2x2", 1, 1],
      ["2x2x2", 3, 3],
    ]);
    const [three, two] = types;
    expect(two).toMatchObject({ pass: 1, review: 0, fail: 2, alignment: 1, damage: 1, missing: 0 });
    // The same corner on two sessions, out of three.
    expect(two.worst).toEqual([{ code: "1-4", place: "Layer 1, front right", problems: 2, checks: 3 }]);
    expect(two.map.layers[0].zones.map((r) => r.length)).toEqual([2, 2]);
    expect(three.map.layers[0].zones.map((r) => r.length)).toEqual([3, 3]);
    expect(three.worst).toEqual([]);
  });

  it("keeps a session whole when one photo missed a row, without placing that photo wrongly", () => {
    const [type, ...rest] = palletTypes(
      [pallet("A", "Cereal")],
      [check({ layer: 1, details: layer(2, 2) }), check({ layer: 2, details: layer(2, 1, 0), verdict: "fail" }), check({ layer: 3, details: layer(2, 2) })],
    );
    expect(rest).toEqual([]);
    expect(type).toMatchObject({ key: "2x2x2", photos: 3, fail: 1 });
    expect(type.map.layers[1]).toMatchObject({ photos: 1, unplaced: 1, grid: "borrowed" });
    expect(type.map.layers[1].zones.flat().every((z) => z.checks === 0)).toBe(true);
  });

  it("counts the fuller grid when a session's photos are split", () => {
    const types = palletTypes([pallet("A", "Cereal")], [check({ layer: 1, details: layer(2, 2) }), check({ layer: 2, details: layer(2, 1) })]);
    expect(types.map((t) => t.key)).toEqual(["2x2x2"]);
  });

  it("puts sessions with no known layout last instead of dropping them", () => {
    const types = palletTypes(
      [pallet("A", "Old one"), pallet("B", "Old two"), pallet("C", "New")],
      [check({ palletId: "A", verdict: "review" }), check({ palletId: "B" }), check({ palletId: "C", details: layer(2, 2) })],
    );
    expect(types.map((t) => [t.key, t.pallets, t.review])).toEqual([
      ["2x2x2", 1, 0],
      ["unknown", 2, 1],
    ]);
  });

  it("puts the size worked on most recently first, however many pallets the others have", () => {
    const pallets = [pallet("A", "Big-1"), pallet("B", "Big-2"), pallet("C", "Big-3"), pallet("D", "New-1")];
    const at = (h: number) => `2026-12-25T${String(h).padStart(2, "0")}:00:00Z`;
    const checks = [
      check({ palletId: "A", details: layer(2, 3), capturedAt: at(8) }),
      check({ palletId: "B", details: layer(2, 3), capturedAt: at(9) }),
      check({ palletId: "C", details: layer(2, 3), capturedAt: at(10) }),
      check({ palletId: "D", details: layer(2, 2), capturedAt: at(20) }),
    ];
    const types = palletTypes(pallets, checks);
    expect(types.map((t) => [t.key, t.pallets, t.latest])).toEqual([
      ["2x2x2", 1, at(20)],
      ["2x3x2", 3, at(10)],
    ]);
    // A new photo on an older size brings it back to the top.
    const again = palletTypes(pallets, [...checks, check({ palletId: "A", layer: 2, details: layer(2, 3), capturedAt: at(21) })]);
    expect(again.map((t) => t.key)).toEqual(["2x3x2", "2x2x2"]);
  });

  it("within one pallet size, puts the case size worked on most recently first", () => {
    const small = { lengthMm: 200, widthMm: 150, heightMm: 100 }, big = { lengthMm: 400, widthMm: 300, heightMm: 250 };
    const pallets = [pallet("A", "Big-1", { caseSize: big }), pallet("B", "Big-2", { caseSize: big }), pallet("C", "Small-1", { caseSize: small })];
    const types = palletTypes(pallets, [
      check({ palletId: "A", details: layer(2, 2), capturedAt: "2026-12-25T08:00:00Z" }),
      check({ palletId: "B", details: layer(2, 2), capturedAt: "2026-12-25T09:00:00Z" }),
      check({ palletId: "C", details: layer(2, 2), capturedAt: "2026-12-25T20:00:00Z" }),
    ]);
    expect(types.map((t) => [t.key, t.pallets])).toEqual([
      ["2x2x2@200x150x100", 1],
      ["2x2x2@400x300x250", 2],
    ]);
  });

  it("leaves out archived pallets", () => {
    const pallets = [pallet("A", "Kept"), pallet("B", "Gone", { archivedAt: "2026-12-20T12:00:00Z" }), pallet("C", "In", { flow: "breakdown" })];
    const checks = ["A", "B", "C"].map((palletId) => check({ palletId, details: layer(2, 2) }));
    expect(palletTypes(pallets, checks)[0]).toMatchObject({ pallets: 2, photos: 2 });
  });

  it("draws every side as high as the pallet, even when a side photo shows fewer rows", () => {
    const side = (face: string, cols: number, rows: number, bad = -1) =>
      check({ kind: "pallet", layer: null, verdict: bad < 0 ? "pass" : "fail", details: { side: face, ...layer(cols, rows, bad) } });
    const [type] = palletTypes(
      [pallet("A", "Cereal", { layersPlanned: 3 })],
      [...[1, 2, 3].map((n) => check({ layer: n, details: layer(2, 2) })), side("front", 2, 2, 0), side("back", 2, 2), side("left", 2, 2), side("right", 2, 3, 0)],
    );
    expect(type).toMatchObject({ key: "2x2x3", photos: 7, fail: 2 });
    for (const s of Object.values(type.map.sides)) expect(s.zones.map((r) => r.length)).toEqual([2, 2, 2]);
    // Two rows out of three: placed by position, top row at the top, and the row between not counted.
    expect(type.map.sides.front).toMatchObject({ photos: 1, unplaced: 0, rough: 1 });
    expect(type.map.sides.front.zones.map((r) => r.map((z) => [z.problems, z.checks]))).toEqual([
      [[1, 1], [0, 1]],
      [[0, 0], [0, 0]],
      [[0, 1], [0, 1]],
    ]);
    expect(type.map.sides.right.rough).toBe(0);
    expect(type.map.sides.right.zones[0][0]).toMatchObject({ checks: 1, problems: 1 });
    const scene = hotspotScene(type.map);
    expect(scene.boxes).toHaveLength(19); // the pallet, its 12 cases, a sheet under layers 2 and 3 and a band per side, nothing over them
    // The front's top left is layer 3's front left case; the right side, seen facing it, starts at the front right.
    expect(scene.boxes.filter((b) => b.id.startsWith("L") && !b.id.endsWith("-sheet") && b.tone !== "pass").map((b) => [b.id, b.tone])).toEqual([["L3z1-0", "fail"], ["L3z1-1", "fail"]]); // nothing saved says what was wrong, so the whole case shows it
    expect(Object.fromEntries(scene.tags.map((t) => [t.text, t.note]))).toMatchObject({ Front: "1 of 1 flagged", Right: "1 of 1 flagged", Back: "No problems" });
  });

  it("averages each case over the pallets, whichever photo found the problem, each pallet counting once", () => {
    const session = (id: string, top: number, front: number) => [
      ...[1, 2, 3].map((n) => check({ palletId: id, layer: n, details: layer(2, 2, n === 1 ? top : -1) })),
      check({ palletId: id, kind: "pallet", layer: null, verdict: front < 0 ? "pass" : "fail", details: { side: "front", ...layer(2, 2, front) } }),
    ];
    const both = (a: LineCheck[], b: LineCheck[]) => palletTypes([pallet("A", "Cereal", { layersPlanned: 3 }), pallet("B", "Soup", { layersPlanned: 3 })], [...a, ...b])[0];
    const flagged = (t: ReturnType<typeof both>) => hotspotScene(t.map).boxes.filter((b) => b.label?.includes("%")).map((b) => [b.label, b.pick!.status, b.pick!.lines.find((l) => l.startsWith("Found"))]);

    // Good on one pallet, bad on the other, seen only from the front: 50%, and the band agrees.
    const side = both(session("A", -1, 2), session("B", -1, -1));
    expect(flagged(side)).toEqual([["1-3 · 50%", "1 of 2 pallets (50%)", "Found on the front in 1 of 2."]]);
    expect(hotspotScene(side.map).boxes.find((b) => b.id === "band-front")?.pick?.status).toBe("1 of 2 pallets (50%)");
    expect(side.worst).toEqual([{ code: "1-3", place: "Layer 1, front left", problems: 1, checks: 2 }]);
    // Found from above and from the front on the same pallet: still one pallet of two.
    expect(flagged(both(session("A", 2, 2), session("B", -1, -1)))).toEqual([["1-3 · 50%", "1 of 2 pallets (50%)", "Found from above in 1 of 2, on the front in 1 of 2."]]);
    // From above in one, from the front in the other: a problem in both.
    expect(flagged(both(session("A", 2, -1), session("B", -1, 2)))).toEqual([["1-3 · 100%", "2 of 2 pallets (100%)", "Found from above in 1 of 2, on the front in 1 of 2."]]);
  });

  it("counts pallets, and says how many sessions they are from", () => {
    const pallets = [pallet("A", "Cereal"), pallet("B", "Cereal", { sessionId: "A" }), pallet("C", "Cereal", { sessionId: "A" }), pallet("D", "Cereal")];
    const checks = ["A", "B", "C", "D"].map((palletId) => check({ palletId, details: layer(2, 2, palletId === "B" ? 0 : -1) }));
    const [type] = palletTypes(pallets, checks);
    expect(type).toMatchObject({ pallets: 4, sessions: 2 });
    expect(type.worst).toEqual([{ code: "1-1", place: "Layer 1, back left", problems: 1, checks: 4 }]);
  });

  it("gives photos without a pallet no group, since nothing says how big theirs was", () => {
    const solo = [check({ palletId: null, verdict: "fail" }), check({ palletId: null }), check({ palletId: null, details: layer(2, 2) })];
    const { types, loose } = grouped([], solo);
    expect(types).toEqual([]);
    expect(loose).toBe(3);
  });

  it("keeps pallets of different heights apart, though their layers are laid out alike", () => {
    const pallets = [pallet("A", "Two high", { layersPlanned: 2 }), pallet("B", "Three high", { layersPlanned: 3 })];
    const types = palletTypes(pallets, [
      check({ palletId: "A", layer: 1, details: layer(2, 2) }),
      check({ palletId: "A", layer: 2, details: layer(2, 2) }),
      check({ palletId: "B", layer: 1, details: layer(2, 2) }),
    ]);
    expect(types.map((t) => [t.key, t.layers, t.pallets]).toSorted()).toEqual([
      ["2x2x2", 2, 1],
      ["2x2x3", 3, 1],
    ]);
    // The layers nobody photographed are still drawn, as not captured.
    expect(types.find((t) => t.key === "2x2x3")!.map.layers.map((l) => [l.photos, l.zones.length])).toEqual([[1, 2], [0, 2], [0, 2]]);
  });

  it("goes by the size set on a pallet, whatever its photos show", () => {
    const set = pallet("A", "Cereal", { size: { wide: 3, deep: 2 } });
    const [type] = palletTypes([set], [check({ layer: 1, details: layer(3, 2, 5), verdict: "fail" }), check({ layer: 2, details: layer(2, 2) }), check({ layer: 3 })]);
    expect(type).toMatchObject({ key: "3x2x2", photos: 3 });
    expect(type.worst).toEqual([{ code: "1-6", place: "Layer 1, front right", problems: 1, checks: 1 }]);
    expect(type.map.layers.map((l) => l.unplaced)).toEqual([0, 1, 1]);
  });
});

describe("palletsBySize", () => {
  it("lists every current pallet under its size, by saved pallet, photos or not", () => {
    const pallets = [
      pallet("A", "Cereal-1220-0900"),
      pallet("B", "Cereal-1220-1000", { startedAt: "2026-12-20T10:00:00Z" }),
      pallet("C", "Soup-1220-1100", { layersPlanned: 3, size: { wide: 2, deep: 2 } }),
      pallet("D", "New-1220-1200"),
      pallet("E", "Cereal-1219-0900", { archivedAt: "2026-12-20T12:00:00Z" }),
    ];
    const checks = [check({ palletId: "A", details: layer(2, 2) })];
    const lists = palletsBySize(pallets, palletSizes(pallets, checks));
    expect([...lists].map(([key, saved]) => [key, saved.map((g) => [g.name, g.pallets.map((x) => x.id)])])).toEqual([
      ["2x2x2", [["Cereal", ["B", "A"]]]], // B has no photo, but it is the same pallet as A
      ["2x2x3", [["Soup", ["C"]]]],
      ["unknown", [["New", ["D"]]]],
    ]);
    // The keys are the cards' own.
    expect(palletTypes(pallets, checks).map((t) => t.key)).toEqual(["2x2x2"]);
  });
});

describe("palletSizes", () => {
  it("knows one size per saved pallet, so a session with no usable photo still has it", () => {
    const pallets = [pallet("A", "Cereal-1220-0900"), pallet("B", "Cereal-1220-1000"), pallet("C", "Soup-1220-1100")];
    const sizes = palletSizes(pallets, [check({ palletId: "A", details: layer(3, 2) }), check({ palletId: "B" })]);
    expect(sizes.get("A")).toEqual({ size: { wide: 3, deep: 2 }, layers: 2, from: "photos", caseSize: null });
    expect(sizes.get("B")).toEqual({ size: { wide: 3, deep: 2 }, layers: 2, from: "photos", caseSize: null });
    expect(sizes.has("C")).toBe(false);
  });

  it("takes the height from the highest layer photographed when none was planned", () => {
    const sizes = palletSizes([pallet("A", "Cereal", { layersPlanned: null })], [check({ layer: 1, details: layer(2, 2) }), check({ layer: 3 })]);
    expect(sizes.get("A")).toEqual({ size: { wide: 2, deep: 2 }, layers: 3, from: "photos", caseSize: null });
  });

  it("puts a size set on one session ahead of the photos of them all", () => {
    const pallets = [pallet("A", "Cereal-1220-0900", { size: { wide: 4, deep: 3 } }), pallet("B", "Cereal-1220-1000")];
    const sizes = palletSizes(pallets, [check({ palletId: "B", details: layer(2, 2) })]);
    expect([...sizes.values()]).toEqual([
      { size: { wide: 4, deep: 3 }, layers: 2, from: "set", caseSize: null },
      { size: { wide: 4, deep: 3 }, layers: 2, from: "set", caseSize: null },
    ]);
  });
});

describe("case sizes within a pallet size", () => {
  const cereal = { lengthMm: 300, widthMm: 200, heightMm: 150 };
  const soup = { lengthMm: 250, widthMm: 250, heightMm: 120 };

  it("gives each case size of one pallet size its own group, drawn at that case size", () => {
    const pallets = [
      pallet("A", "Cereal-1220-0900", { caseSize: cereal }),
      pallet("B", "Cereal-1220-1000"),
      pallet("C", "Soup-1220-1100", { caseSize: soup }),
      pallet("D", "Paper-1220-1200"),
    ];
    const checks = ["A", "B", "C", "D"].map((id) => check({ palletId: id, details: layer(2, 2) }));
    const types = palletTypes(pallets, checks);
    expect(types.map((t) => [t.key, t.pallets]).toSorted()).toEqual([
      ["2x2x2", 1],
      ["2x2x2@250x250x120", 1],
      ["2x2x2@300x200x150", 2],
    ]);
    // A session without the case size still has it from its saved pallet's other sessions.
    expect(palletSizes(pallets, checks).get("B")?.caseSize).toEqual(cereal);
    const t = types.find((x) => x.key.endsWith("@300x200x150"))!;
    expect(t.caseSize).toEqual(cereal);
    expect(hotspotScene(t.map, t.caseSize).layerH).toBeCloseTo(0.15, 6);
  });
});
