import { describe, expect, it } from "vitest";
import { codesOnCases } from "./photo-check";

// Two cases side by side on a 1000 × 500 photo; the finder's shapes and the reader's codes are shares of it.
const result = {
  width: 1000,
  height: 500,
  cartons: [{ box: [0, 0, 500, 500] }, { box: [500, 0, 1000, 500] }],
} as unknown as Parameters<typeof codesOnCases>[2]["result"];
const names = ["1", "2"];
const quad = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
// A streak of stretch wrap the barcode finder takes for bars, across case 2.
const streak = { kind: "barcode" as const, corners: quad(0.6, 0.3, 0.7, 0.7) };

describe("codesOnCases", () => {
  it("takes the cases as unlabelled when nothing was read: no shape is called an unreadable label", () => {
    expect(codesOnCases([], [streak], { result, names })).toEqual({ codes: [], codesUnread: [] });
  });

  it("lists a shape not read when other codes on the photo were", () => {
    const read = [{ format: "ITF14", text: "1234", at: { x: 0.25, y: 0.5 }, corners: quad(0.2, 0.45, 0.3, 0.55) }];
    const out = codesOnCases(read as Parameters<typeof codesOnCases>[0], [streak], { result, names });
    expect(out.codes.map((c) => c.case)).toEqual(["1"]);
    expect(out.codesUnread.map((u) => u.case)).toEqual(["2"]);
  });

  // Two QR codes close together, which the finder joined into one tilted shape twice their size.
  const qrA = { format: "QRCode", text: "A", at: { x: 0.4, y: 0.5 }, corners: quad(0.35, 0.45, 0.45, 0.55) };
  const qrB = { format: "QRCode", text: "A", at: { x: 0.6, y: 0.5 }, corners: quad(0.55, 0.45, 0.65, 0.55) };
  const joined = { kind: "qr" as const, corners: quad(0.3, 0.3, 0.7, 0.7) };

  it("outlines a QR code where the reader found it, not by a finder's shape joining two", () => {
    const out = codesOnCases([qrA, qrB] as Parameters<typeof codesOnCases>[0], [joined], { result, names });
    expect(out.codes.map((c) => c.case)).toEqual(["1", "2"]);
    expect(out.codes[0].quad).toEqual(qrA.corners.map((p) => [p.x, p.y]));
    expect(out.codes[1].quad).toEqual(qrB.corners.map((p) => [p.x, p.y]));
    expect(out.codesUnread).toEqual([]);
  });

  it("still outlines a barcode by the finder's shape round its bars", () => {
    const line = { format: "ITF14", text: "1234", at: { x: 0.25, y: 0.5 }, corners: quad(0.2, 0.5, 0.3, 0.5) };
    const bars = { kind: "barcode" as const, corners: quad(0.2, 0.45, 0.3, 0.55) };
    const out = codesOnCases([line] as Parameters<typeof codesOnCases>[0], [bars], { result, names });
    expect(out.codes[0].quad).toEqual(bars.corners.map((p) => [p.x, p.y]));
  });
});
