import { describe, expect, it } from "vitest";
import { FOCUS_MARGIN, focusOfCheck, focusOn } from "./focus";

describe("focusOn", () => {
  it("frames the boxes with an even margin in pixels", () => {
    // A 4:3 photo; the boxes cover x 0.25..0.75, y 0.3..0.7 (2000 x 1200 px of 4000 x 3000 → aspect 4/3).
    const f = focusOn([{ x: 0.25, y: 0.3, w: 0.25, h: 0.4 }, { x: 0.5, y: 0.3, w: 0.25, h: 0.4 }], 4 / 3)!;
    const m = FOCUS_MARGIN * Math.max(0.5 * (4 / 3), 0.4); // in height units
    expect(f.x).toBeCloseTo(0.25 - m / (4 / 3), 3);
    expect(f.y).toBeCloseTo(0.3 - m, 3);
    expect(f.w).toBeCloseTo(0.5 + (2 * m) / (4 / 3), 3);
    expect(f.h).toBeCloseTo(0.4 + 2 * m, 3);
    expect(f.aspect).toBeCloseTo((f.w * 4) / 3 / f.h, 3);
  });

  it("keeps the window inside the photo", () => {
    const f = focusOn([{ x: 0, y: 0.5, w: 0.3, h: 0.5 }], 1)!;
    expect(f.x).toBe(0);
    expect(f.y + f.h).toBeLessThanOrEqual(1);
  });

  it("doesn't blow up a lone small case", () => {
    const f = focusOn([{ x: 0.5, y: 0.5, w: 0.02, h: 0.02 }], 1)!;
    expect(f.w).toBeCloseTo(0.25, 3);
    expect(f.h).toBeCloseTo(0.25, 3);
  });

  it("is null for the whole photo, nothing usable, or a bad shape", () => {
    expect(focusOn([{ x: 0, y: 0, w: 1, h: 1 }], 1)).toBeNull();
    expect(focusOn([], 1)).toBeNull();
    expect(focusOn([{ x: 0.1, y: 0.1, w: 0, h: 0.2 }, null, "x"], 1)).toBeNull();
    expect(focusOn([{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }], 0)).toBeNull();
  });
});

describe("focusOfCheck", () => {
  const layout = { aspect: 1, cases: [{ x: 0.4, y: 0.4, w: 0.2, h: 0.2, v: "pass" }] };

  it("includes what the findings marked, so an empty slot isn't cropped away", () => {
    const f = focusOfCheck({ layout }, [{ area: { x: 0.1, y: 0.4, w: 0.2, h: 0.2 } }, { spot: { x: 0.45, y: 0.7, w: 0.05, h: 0.1 } }])!;
    expect(f.x).toBeLessThan(0.1);
    expect(f.y + f.h).toBeGreaterThan(0.8);
  });

  it("is null without a saved layout", () => {
    expect(focusOfCheck({}, [])).toBeNull();
    expect(focusOfCheck(null, null)).toBeNull();
  });
});
