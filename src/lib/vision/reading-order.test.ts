import { describe, expect, it } from "vitest";
import { gridPositions, readingOrder, type Corners } from "./reading-order";

describe("readingOrder", () => {
  it("numbers a 2 x 2 layer back left, back right, front left, front right, whatever the model's order", () => {
    const backLeft: Corners = [100, 100, 300, 300];
    const backRight: Corners = [300, 100, 500, 300];
    const frontLeft: Corners = [100, 300, 300, 500];
    const frontRight: Corners = [300, 300, 500, 500];
    // The model listed them front right, back left, front left, back right.
    expect(readingOrder([frontRight, backLeft, frontLeft, backRight])).toEqual([1, 3, 2, 0]);
  });

  it("keeps a slightly crooked row together", () => {
    const row: Corners[] = [
      [400, 130, 600, 330],
      [0, 100, 200, 300],
      [200, 160, 400, 360],
    ];
    expect(readingOrder(row)).toEqual([1, 2, 0]);
  });

  it("leaves one case or none as they are", () => {
    expect(readingOrder([])).toEqual([]);
    expect(readingOrder([[0, 0, 1, 1]])).toEqual([0]);
  });
});

describe("gridPositions", () => {
  const backLeft: Corners = [100, 100, 300, 300];
  const backRight: Corners = [300, 100, 500, 300];
  const frontLeft: Corners = [100, 300, 300, 500];
  const frontRight: Corners = [300, 300, 500, 500];

  it("numbers each case by its cell: back left 1, back right 2, front left 3, front right 4", () => {
    expect(gridPositions([frontRight, backLeft, frontLeft, backRight])).toEqual([4, 1, 3, 2]);
  });

  it("leaves a missed case's number empty instead of shifting the others", () => {
    expect(gridPositions([backLeft, frontLeft, frontRight])).toEqual([1, 3, 4]);
  });

  it("numbers a 3-wide layer across", () => {
    const row = (y: number): Corners[] => [0, 1, 2].map((c) => [c * 200, y, c * 200 + 200, y + 150] as const);
    expect(gridPositions([...row(0), ...row(150)])).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
