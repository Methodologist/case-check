import { describe, expect, it } from "vitest";
import { INPUT_SIZE, letterbox } from "./carton-seg";
import { faceAlignment, topsOnly, type FaceSplit } from "./faces";
import { measureSeam, type Seam, type Side } from "./seam";

// A 900 x 1600 photo (0.4 input pixels per photo pixel) of two cases 320 wide, side by side.
const lb = letterbox(900, 1600);
const CASE = 320, TOP = 700, BOTTOM = 1150;

/** The model's input: two light cases, a dark gap from x = 440 that is `at(y)` wide, carpet around. */
function photo(at: (y: number) => number, gapGrey = 40, tape?: [number, number]): Uint8ClampedArray {
  const g = new Uint8ClampedArray(INPUT_SIZE * INPUT_SIZE).fill(80);
  const shade = (x: number, y: number) => {
    if (y < TOP || y > BOTTOM || x < 440 - CASE || x > 440 + at(y) + CASE) return 80;
    if (tape && y > tape[0] && y < tape[1]) return 220;
    return x > 440 && x < 440 + at(y) ? gapGrey : 170;
  };
  const N = 5;
  for (let r = 0; r < INPUT_SIZE; r++)
    for (let c = 0; c < INPUT_SIZE; c++) {
      let s = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) s += shade((c + (i + 0.5) / N - lb.padX) / lb.scale, (r + (j + 0.5) / N - lb.padY) / lb.scale);
      g[r * INPUT_SIZE + c] = s / (N * N);
    }
  return g;
}

/** The outlines' facing sides, a few pixels into the gap, as the model's masks run. */
const right: Side = [{ x: 443, y: TOP }, { x: 443, y: BOTTOM }];
const leftOf = (at: (y: number) => number): Side => [{ x: 437 + at(TOP), y: TOP }, { x: 437 + at(BOTTOM), y: BOTTOM }];
const reading = (at: (y: number) => number, grey?: number, tape?: [number, number]) => measureSeam(photo(at, grey, tape), lb, right, leftOf(at), CASE);
/** A measured seam (the test fails on "covered" or nothing). */
const measure = (at: (y: number) => number, grey?: number, tape?: [number, number]): Seam => {
  const s = reading(at, grey, tape);
  if (!s || s === "covered") throw new Error(`expected a seam, got ${s}`);
  return s;
};

describe("measureSeam", () => {
  const wedge = (y: number) => (30 * (y - TOP)) / (BOTTOM - TOP);

  it("follows a gap that opens towards the bottom", () => {
    const s = measure(wedge);
    expect(s.top / CASE).toBeLessThan(0.02);
    expect(Math.abs(s.middle - 15)).toBeLessThan(2.5);
    expect(Math.abs(s.bottom - 28)).toBeLessThan(2.5);
  });

  it("measures an even gap, and next to nothing for a closed seam", () => {
    const even = measure(() => 26);
    for (const w of [even.top, even.middle, even.bottom]) expect(Math.abs(w - 26)).toBeLessThan(2.5);
    const closed = measure(() => 4);
    expect(Math.max(closed.top, closed.bottom) / CASE).toBeLessThan(0.03);
  });

  it("isn't thrown by tape across part of the gap", () => {
    expect(Math.abs(measure(wedge, 40, [880, 960]).bottom - 28)).toBeLessThan(3);
  });

  it("finds the closed seam when the outlines stop short of it at tape (a false gap between them)", () => {
    // The cases touch (a 4 px seam), but each outline stops 60 px short: 38% of a case apart.
    const short: [Side, Side] = [
      [{ x: 383, y: TOP }, { x: 383, y: BOTTOM }],
      [{ x: 504, y: TOP }, { x: 504, y: BOTTOM }],
    ];
    const s = measureSeam(photo(() => 4, 40, [880, 960]), lb, ...short, CASE);
    if (!s || s === "covered") throw new Error(`expected a seam, got ${s}`);
    expect(Math.max(s.top, s.bottom) / CASE).toBeLessThan(0.03);
  });

  it("says the seam is covered when nothing between the outlines is darker than the cases", () => {
    expect(reading(() => 26, 170)).toBe("covered"); // a light strip, no dark line
    expect(reading(() => 26, 40, [TOP - 20, BOTTOM + 20])).toBe("covered"); // tape over the whole seam
  });

  it("gives nothing when the cases aren't neighbours", () => {
    expect(reading(() => 200)).toBeNull();
  });
});

describe("faceAlignment with the gap followed from top to bottom", () => {
  const face = (a: number, b: number): FaceSplit => ({ left: a, right: b, crease: null, side: null, front: [a, b] });
  const pair = (gap: number, side: FaceSplit["side"] = null) => [
    { box: [0, 0, 100, 150] as [number, number, number, number], faces: { ...face(0, 100), side } },
    { box: [100, 0, 200, 150] as [number, number, number, number], faces: face(100 + gap, 200 + gap) },
  ];
  const seam = (top: number, bottom: number): Seam => ({ top, middle: (top + bottom) / 2, bottom, corners: [] });
  const gapOf = (gap: number, s: Seam | "covered" | null, side: FaceSplit["side"] = null) => faceAlignment(pair(gap, side), 300, () => s).gaps[0];

  it("reviews a gap open at one end that the single edges read as closed", () => {
    const g = gapOf(0, seam(1, 9));
    expect(g.verdict).toBe("review");
    expect(g.share).toBeCloseTo(0.09);
    expect(g.seam).toMatchObject({ widest: "bottom", middleShare: 0.05 });
  });

  it("fails one that is wide halfway up too, and passes a closed seam", () => {
    expect(gapOf(0, seam(8, 10)).verdict).toBe("fail");
    expect(gapOf(0, seam(1, 3)).verdict).toBe("pass");
  });

  it("trusts a closed seam over outlines that stop short of it (tape over the seam)", () => {
    const g = gapOf(12, seam(1, 3));
    expect(g).toMatchObject({ verdict: "pass", covered: false });
    expect(g.share).toBeCloseTo(0.03);
  });

  it("keeps the fronts' gap when a side face shows between them: that light strip is a turned case", () => {
    expect(gapOf(12, seam(1, 3), "right")).toMatchObject({ verdict: "fail", seam: null, sideShowing: true });
    expect(gapOf(12, "covered", "right")).toMatchObject({ verdict: "fail", covered: false });
  });

  it("still fails a gap that is wide all the way, or one with no seam to see", () => {
    expect(gapOf(12, seam(1, 14)).verdict).toBe("fail");
    expect(gapOf(12, seam(10, 12)).verdict).toBe("fail");
    expect(gapOf(12, null).verdict).toBe("fail");
  });

  it("from above, takes no side face between two cases: that is tape at a case's edge (topsOnly)", () => {
    // As on our photo: tape near case 1's left edge read as a side face 60 px wide, the outlines touching.
    const taped = [
      { box: [0, 0, 100, 150] as [number, number, number, number], faces: face(0, 100) },
      { box: [100, 0, 200, 150] as [number, number, number, number], faces: { left: 100, right: 200, crease: 130, side: "left" as const, front: [130, 200] as [number, number] } },
    ];
    const closed = seam(2, 3);
    expect(faceAlignment(taped, 300, () => closed).gaps[0]).toMatchObject({ verdict: "fail", sideShowing: true }); // a side photo: a turned case
    expect(faceAlignment(topsOnly(taped), 300, () => closed).gaps[0]).toMatchObject({ verdict: "pass", sideShowing: false }); // from above
    expect(faceAlignment(topsOnly(taped), 300, () => closed).flares).toEqual([]);
  });

  it("reviews, never fails, a gap whose seam is covered, and passes outlines that touch", () => {
    expect(gapOf(12, "covered")).toMatchObject({ verdict: "review", covered: true });
    expect(gapOf(0, "covered")).toMatchObject({ verdict: "pass", covered: false });
  });
});
