import { describe, expect, it } from "vitest";
import { interlockedTen, layerPattern, overhangMm, PALLET_48X40, placedBounds, type Rect } from "./patterns";

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("interlockedTen", () => {
  const p = interlockedTen();

  it("has two alternating layers of ten cases that fit on the pallet without overlapping", () => {
    for (const layer of p.layers) {
      expect(layer.slots).toHaveLength(10);
      for (const r of layer.slots) expect(overhangMm(r, PALLET_48X40)).toBe(0);
      layer.slots.forEach((a, i) => layer.slots.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    }
  });

  it("alternates A, B, A, ... by layer number", () => {
    expect([1, 2, 3, 4].map((n) => layerPattern(p, n).id)).toEqual(["A", "B", "A", "B"]);
    expect(() => layerPattern(p, 0)).toThrow();
  });

  it("interlocks: the two layers are not the same", () => {
    expect(p.layers[0].slots).not.toEqual(p.layers[1].slots);
  });
});

describe("placedBounds and overhangMm", () => {
  const r: Rect = { x: 0, y: 0, w: 400, h: 300 };

  it("moves the rectangle", () => {
    expect(placedBounds(r, 10, -5, 0)).toEqual({ x: 10, y: -5, w: 400, h: 300 });
  });

  it("a quarter turn swaps width and height about the centre", () => {
    const b = placedBounds(r, 0, 0, 90);
    expect(b.w).toBeCloseTo(300);
    expect(b.h).toBeCloseTo(400);
    expect(b.x).toBeCloseTo(50);
    expect(b.y).toBeCloseTo(-50);
  });

  it("measures how far past the edge", () => {
    expect(overhangMm({ x: -12, y: 0, w: 100, h: 100 }, PALLET_48X40)).toBe(12);
    expect(overhangMm({ x: 1200, y: 0, w: 40, h: 100 }, PALLET_48X40)).toBe(21);
    expect(overhangMm({ x: 10, y: 10, w: 100, h: 100 }, PALLET_48X40)).toBe(0);
  });
});
