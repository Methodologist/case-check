import { describe, expect, it } from "vitest";
import type { Box } from "./carton-seg";
import type { Carton, CartonResult } from "./carton-model";
import { applyStackGrid, joinCartons, fitStackGrid, groupRows } from "./stack-grid";

type Case = { box: Box; score: number };
const c = (x0: number, y0: number, x1: number, y1: number, score = 0.88): Case => ({ box: [x0, y0, x1, y1], score });

/** A tidy load: `rows` rows of `cols` cases, w x h each, from (x, y). */
function load(rows: number, cols: number, w = 40, h = 40, x = 100, y = 100): Case[] {
  const out: Case[] = [];
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) out.push(c(x + k * w, y + r * h, x + (k + 1) * w, y + (r + 1) * h));
  return out;
}

/**
 * What the model found on a phone photo of a finished pallet (544 x 367): seven rows of seven
 * fronts, a slanted row of tops above, a pallet block and two slivers of the deck below, and the
 * last case of the top front row outlined in two pieces.
 */
const PALLET_PHOTO: Case[] = [
  c(288, 15, 327, 49, 0.69), c(319, 16, 346, 49, 0.48), c(216, 16, 255, 50, 0.48), c(321, 16, 366, 52, 0.47),
  c(335, 17, 367, 51, 0.43), c(179, 17, 223, 52, 0.41), c(139, 35, 181, 52, 0.41),
  c(383, 49, 410, 93, 0.78), c(291, 49, 332, 94, 0.89), c(252, 49, 292, 94, 0.89), c(134, 50, 174, 94, 0.86),
  c(213, 50, 253, 94, 0.89), c(173, 50, 213, 94, 0.87), c(331, 50, 371, 94, 0.88), c(368, 51, 385, 93, 0.75),
  c(137, 93, 174, 132), c(370, 93, 407, 132), c(252, 93, 293, 133), c(292, 93, 331, 132), c(213, 93, 253, 133), c(331, 93, 370, 132), c(173, 94, 213, 132),
  c(368, 131, 406, 170), c(138, 131, 175, 170), c(175, 132, 214, 170), c(292, 132, 330, 170), c(330, 132, 369, 170), c(214, 132, 253, 171), c(252, 132, 292, 170),
  c(141, 169, 177, 204), c(215, 169, 253, 204), c(367, 169, 403, 205), c(176, 169, 215, 204), c(292, 169, 329, 203), c(253, 169, 291, 204), c(329, 169, 368, 204),
  c(292, 203, 329, 239), c(216, 203, 254, 239), c(142, 203, 178, 240), c(178, 203, 215, 240), c(366, 204, 402, 239), c(328, 204, 367, 240), c(252, 204, 291, 239),
  c(253, 238, 291, 274), c(290, 238, 328, 274), c(216, 238, 254, 273), c(328, 239, 365, 274), c(179, 239, 215, 274), c(145, 239, 179, 274), c(364, 239, 400, 274),
  c(217, 273, 254, 305), c(289, 273, 328, 305), c(362, 273, 398, 305), c(180, 273, 216, 304), c(254, 273, 289, 305), c(143, 273, 180, 305), c(326, 273, 363, 306),
  c(138, 303, 166, 341, 0.75), // the pallet's left block
  c(289, 304, 324, 316, 0.41), c(326, 304, 365, 317, 0.55), // slivers of the deck
];
const find = (x0: number, y0: number) => PALLET_PHOTO.findIndex((k) => k.box[0] === x0 && k.box[1] === y0);

describe("groupRows", () => {
  it("groups boxes into rows, top to bottom and left to right", () => {
    const rows = groupRows(load(2, 3).map((k) => k.box));
    expect(rows.map((r) => r.members)).toEqual([[0, 1, 2], [3, 4, 5]]);
  });
});

describe("fitStackGrid on a real pallet photo", () => {
  const grid = fitStackGrid(PALLET_PHOTO);

  it("leaves out the pallet block and the deck below the load", () => {
    expect(grid.ignored).toEqual(
      expect.arrayContaining([
        { index: find(138, 303), reason: "below" },
        { index: find(289, 304), reason: "below" },
        { index: find(326, 304), reason: "below" },
      ]),
    );
    expect(grid.ignored).toHaveLength(3);
  });

  it("joins the case outlined in two pieces, and nothing else", () => {
    expect(grid.joins).toEqual([[find(368, 51), find(383, 49)]]);
  });

  it("keeps every front, and the tops resting on the load", () => {
    expect(grid.keep).toHaveLength(PALLET_PHOTO.length - 3);
    expect(grid.keep).toContain(find(288, 15));
  });
});

describe("fitStackGrid", () => {
  it("changes nothing on a tidy load", () => {
    expect(fitStackGrid(load(4, 5))).toEqual({ keep: [...Array(20).keys()], ignored: [], joins: [] });
  });

  it("keeps a partial top layer that rests on the load", () => {
    const cases = [...load(3, 5), c(100, 60, 140, 100), c(140, 60, 180, 100)];
    expect(fitStackGrid(cases).ignored).toEqual([]);
  });

  it("leaves out something above that isn't resting on the load", () => {
    const cases = [...load(3, 5), c(160, 0, 200, 30)]; // a box on a shelf behind, well clear of the top
    expect(fitStackGrid(cases).ignored).toEqual([{ index: 15, reason: "above" }]);
  });

  it("leaves out something above but off to the side of the load", () => {
    const cases = [...load(3, 5), c(400, 60, 440, 100)];
    expect(fitStackGrid(cases).ignored).toEqual([{ index: 15, reason: "above" }]);
  });

  it("judges widths within each row, so interlocked layers aren't joined", () => {
    // Long faces (60) on one row, short ends (40) on the next: columns don't line up.
    const cases = [...load(1, 4, 60, 40, 100, 100), ...load(1, 6, 40, 40, 100, 140), ...load(1, 4, 60, 40, 100, 180)];
    expect(fitStackGrid(cases)).toEqual({ keep: [...Array(14).keys()], ignored: [], joins: [] });
  });

  it("doesn't join two narrow cases that together are much wider than one", () => {
    // Two short ends, 0.7 of the row's case each: 1.4 together is more than one case.
    const cases = [...load(1, 4, 50, 40), c(300, 100, 335, 140), c(335, 100, 370, 140)];
    expect(fitStackGrid(cases).joins).toEqual([]);
  });

  it("doesn't join two pieces with a gap between them", () => {
    const cases = [...load(1, 4, 40, 40), c(260, 100, 278, 140), c(285, 100, 300, 140)];
    expect(fitStackGrid(cases).joins).toEqual([]);
  });

  it("keeps everything when no row has two confident cases", () => {
    const column = [c(100, 100, 140, 140), c(100, 140, 140, 180), c(105, 180, 125, 215)];
    expect(fitStackGrid(column).ignored).toEqual([]);
  });

  it("doesn't let a row of faint guesses become the load", () => {
    const faint = [c(100, 300, 140, 340, 0.45), c(140, 300, 180, 340, 0.45), c(180, 300, 220, 340, 0.45)];
    const cases = [...load(1, 4), ...faint]; // the load is the confident row; the faint row is below it
    expect(fitStackGrid(cases).ignored.map((g) => g.reason)).toEqual(["below", "below", "below"]);
  });
});

describe("applyStackGrid", () => {
  const carton = (box: Box, score: number, front: [number, number]): Carton => ({
    box,
    score,
    mask: Uint8Array.from([box[0] < 150 ? 1 : 0, box[0] >= 150 ? 1 : 0, 0, 0]),
    outline: { points: [{ x: box[0], y: box[1] }, { x: box[2], y: box[3] }], areaPx: (box[2] - box[0]) * (box[3] - box[1]) },
    edge: null,
    faces: { left: box[0], right: box[2], crease: null, side: null, front },
    frontEdge: null,
    damage: null,
  });
  const result = (cartons: Carton[]): CartonResult => ({
    model: "test",
    width: 500,
    height: 400,
    letterbox: { scale: 1, padX: 0, padY: 0, width: 500, height: 400 },
    maskSize: { width: 2, height: 2 },
    cartons,
    ms: 1,
    damage: { status: "skipped" },
  });

  it("drops what is below the load and joins split cases, keeping the numbering order", () => {
    const row = [0, 1, 2].map((k) => carton([20 + k * 40, 100, 60 + k * 40, 140], 0.9, [20 + k * 40, 60 + k * 40]));
    const pieces = [carton([140, 100, 158, 140], 0.7, [140, 158]), carton([157, 100, 180, 140], 0.8, [157, 180])];
    const block = carton([20, 140, 45, 175], 0.75, [20, 45]);
    const second = [0, 1, 2, 3].map((k) => carton([20 + k * 40, 60, 60 + k * 40, 100], 0.9, [20 + k * 40, 60 + k * 40]));
    const out = applyStackGrid(result([...row, pieces[0], block, pieces[1], ...second]));

    expect(out.result.cartons).toHaveLength(8); // 3 + 1 joined + 4; the block is gone
    expect(out.ignored).toEqual([{ box: [20, 140, 45, 175], reason: "below" }]);
    expect(out.joined).toEqual([3]);
    const j = out.result.cartons[3];
    expect(j.box).toEqual([140, 100, 180, 140]);
    expect(j.score).toBe(0.8);
    expect(j.faces?.front).toEqual([140, 180]);
    expect(Array.from(j.mask)).toEqual([1, 1, 0, 0]);
  });

  it("leaves a joined case's damage unjudged: each piece was scored from half a case", () => {
    const half = { score: 0.8, lowest: 0.8, cam: new Float32Array(49), camSize: 7, crop: { x: 0, y: 0, w: 100, h: 100 }, fit: { scale: 1, padX: 0, padY: 0 } };
    const a = { ...carton([140, 100, 158, 140], 0.7, [140, 158]), damage: half };
    const b = { ...carton([157, 100, 180, 140], 0.8, [157, 180]), damage: { ...half, score: 0.4, lowest: 0.4 } };
    expect(joinCartons(a, b).damage).toBeNull();
  });
});
