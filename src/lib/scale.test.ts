import { describe, expect, it } from "vitest";
import { distance, markerSkew, measureMm, mmPerPixel, type Point } from "./scale";

// A 50 mm marker seen straight on, 200 px per side, so 0.25 mm per pixel.
const square: Point[] = [
  { x: 100, y: 100 },
  { x: 300, y: 100 },
  { x: 300, y: 300 },
  { x: 100, y: 300 },
];

describe("distance", () => {
  it("is the straight-line distance", () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
});

describe("mmPerPixel", () => {
  it("divides the real marker size by its size in pixels", () => {
    expect(mmPerPixel(square, 50)).toBeCloseTo(0.25);
  });

  it("does not depend on how the marker is rotated in the photo", () => {
    const angle = Math.PI / 6;
    const rotated = square.map(({ x, y }) => ({
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    }));
    expect(mmPerPixel(rotated, 50)).toBeCloseTo(0.25);
  });

  it("rejects anything that is not four corners", () => {
    expect(() => mmPerPixel(square.slice(0, 3), 50)).toThrow(/4 corners/);
  });

  it("rejects a missing or nonsensical marker size", () => {
    expect(() => mmPerPixel(square, 0)).toThrow(/positive/);
    expect(() => mmPerPixel(square, Number.NaN)).toThrow(/positive/);
  });

  it("rejects corners that are all in one place", () => {
    const point = { x: 5, y: 5 };
    expect(() => mmPerPixel([point, point, point, point], 50)).toThrow(/same point/);
  });
});

describe("markerSkew", () => {
  it("is 1 for a marker seen straight on", () => {
    expect(markerSkew(square)).toBeCloseTo(1);
  });

  it("grows when the view is tilted (the far side looks shorter)", () => {
    const tilted: Point[] = [
      { x: 120, y: 100 },
      { x: 280, y: 100 },
      { x: 300, y: 300 },
      { x: 100, y: 300 },
    ];
    expect(markerSkew(tilted)).toBeGreaterThan(1.1);
  });
});

describe("measureMm", () => {
  it("measures a 400 px box edge as 100 mm at 0.25 mm per pixel", () => {
    const scale = mmPerPixel(square, 50);
    expect(measureMm({ x: 0, y: 0 }, { x: 400, y: 0 }, scale)).toBeCloseTo(100);
  });
});
