import { describe, expect, it } from "vitest";
import {
  caseFor,
  casesWithoutCode,
  cleanText,
  codeLetter,
  finderShapeFor,
  sameLabel,
  codesAcross,
  codesHeadline,
  codesOf,
  formatLabel,
  fullOutline,
  groupCodes,
  MAX_CODE_TEXT,
  notReadShapes,
  roundQuad,
  unreadOf,
  type Quad,
  type SeenCode,
  type UnreadCode,
} from "./codes";

const code = (text: string, c: string | null, format = "ITF14"): SeenCode => ({ format, text, case: c });

describe("codesOf", () => {
  it("reads saved codes, and gives null for a check saved before codes were read", () => {
    expect(codesOf({ codes: [code("1", "1-1")] })).toEqual([code("1", "1-1")]);
    expect(codesOf({ codes: [] })).toEqual([]);
    expect(codesOf({})).toBeNull();
    expect(codesOf({ codes: null })).toBeNull();
    expect(codesOf({ codes: [{ text: "1" }] })).toBeNull();
  });
});

describe("cleanText", () => {
  it("shows hidden characters and caps the length", () => {
    expect(cleanText("01\u001d17")).toBe("01␣17");
    expect(cleanText("x".repeat(MAX_CODE_TEXT + 5))).toHaveLength(MAX_CODE_TEXT);
  });
});

describe("formatLabel", () => {
  it("names familiar types and spaces out the rest", () => {
    expect(formatLabel("ITF14")).toBe("ITF-14");
    expect(formatLabel("QRCode")).toBe("QR");
    expect(formatLabel("MaxiCode")).toBe("Maxi Code");
  });
});

describe("fullOutline", () => {
  it("takes a 2-D code's corners as the whole code, not a barcode's", () => {
    for (const f of ["QRCode", "MicroQRCode", "DataMatrix", "Aztec", "PDF417"]) expect(fullOutline(f)).toBe(true);
    for (const f of ["ITF14", "Code128", "EAN13", "DataBarExp"]) expect(fullOutline(f)).toBe(false);
  });
});

describe("caseFor", () => {
  const boxes = [
    [0, 0, 100, 100],
    [40, 40, 60, 60],
    [200, 0, 300, 100],
  ] as const;
  it("picks the smallest outline holding the code's centre", () => {
    expect(caseFor({ x: 50, y: 50 }, boxes)).toBe(1);
    expect(caseFor({ x: 10, y: 10 }, boxes)).toBe(0);
    expect(caseFor({ x: 250, y: 50 }, boxes)).toBe(2);
    expect(caseFor({ x: 150, y: 50 }, boxes)).toBe(-1);
  });
});

describe("groupCodes", () => {
  it("puts the same codes together, the odd one out last", () => {
    const groups = groupCodes([code("A", "1-1"), code("B", "1-2"), code("A", "1-3"), code("A", null), code("A", "1-1", "QRCode")]);
    expect(groups).toEqual([
      { text: "A", formats: ["ITF14", "QRCode"], count: 4, cases: ["1-1", "1-3"], offCase: 1 },
      { text: "B", formats: ["ITF14"], count: 1, cases: ["1-2"], offCase: 0 },
    ]);
    expect(codesHeadline(groups)).toBe("5 codes read: 2 different.");
  });
  it("says when they all match, or none were read", () => {
    expect(codesHeadline(groupCodes([code("A", "1"), code("A", "2")]))).toBe("2 codes read, all the same.");
    expect(codesHeadline(groupCodes([code("A", "1")]))).toBe("1 code read.");
    expect(codesHeadline([])).toBe("No labeled boxes shown");
  });
});

describe("codesAcross", () => {
  it("names cases by photo outside layer photos, lists unreadable ones, and counts photos not read", () => {
    const sq: Quad = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const out = codesAcross(
      [
        { kind: "layer", details: { codes: [{ ...code("A", "2-3"), quad: sq }], codesUnread: [{ kind: "barcode", case: "2-1", quad: sq }] } },
        { kind: "pallet", details: { codes: [code("A", "3"), code("B", null)], codesUnread: [{ kind: "qr", case: "4", quad: sq }, { kind: "qr", case: null, quad: sq }] } },
        { kind: "layer", details: {} },
      ],
      (c) => (c.kind === "pallet" ? "Front" : "Layer"),
    );
    expect(out).toEqual({
      codes: [code("A", "2-3"), code("A", "Front 3"), code("B", null)],
      failed: ["2-1", "Front 4", "Front, not on a case"],
      read: 2,
      notRead: 1,
    });
  });
});

const box = (x0: number, y0: number, x1: number, y1: number): Quad => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe("positions", () => {
  it("rounds corners and reads back saved unread codes, ignoring bad ones", () => {
    expect(roundQuad([{ x: 0.123456, y: 0.5 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }])).toEqual([[0.1235, 0.5], [1, 0], [1, 1], [0, 1]]);
    const u: UnreadCode = { kind: "qr", case: "1-1", quad: box(0, 0, 0.1, 0.1) };
    const read = [code("A", "1-2")];
    expect(unreadOf({ codes: read, codesUnread: [u] })).toEqual([u]);
    expect(unreadOf({ codes: read })).toEqual([]);
    expect(unreadOf({ codes: read, codesUnread: [{ kind: "qr", case: "1-1", quad: [[0, 0]] }] })).toEqual([]);
    expect(codesOf({ codes: [{ ...code("A", "1"), quad: box(0, 0, 1, 1) }] })?.[0].quad).toEqual(box(0, 0, 1, 1));
  });
});

describe("notReadShapes", () => {
  it("keeps only finder shapes no read code covers, once each", () => {
    const read = [box(0.1, 0.1, 0.3, 0.2)];
    const shapes = [
      { kind: "barcode" as const, quad: box(0.11, 0.09, 0.31, 0.21) }, // the read one, found again
      { kind: "barcode" as const, quad: box(0.6, 0.6, 0.8, 0.7) }, // there but not read
      { kind: "qr" as const, quad: box(0.62, 0.61, 0.79, 0.69) }, // the same label from the other finder
    ];
    expect(notReadShapes(shapes, read)).toEqual([shapes[1]]);
  });
});

describe("sameLabel", () => {
  it("joins a barcode's thin read line to the finder's box round its bars, and keeps neighbours apart", () => {
    const bars = box(0.45, 0.19, 0.6, 0.21); // the finder's box round the bars
    const line = box(0.46, 0.215, 0.59, 0.216); // the reader's line, just below it
    expect(sameLabel(bars, line)).toBe(true);
    expect(finderShapeFor(line, [{ quad: box(0, 0, 0.1, 0.1) }, { quad: bars }])?.quad).toEqual(bars);
    expect(notReadShapes([{ quad: bars }], [line])).toEqual([]);
    expect(sameLabel(bars, box(0.05, 0.19, 0.2, 0.21))).toBe(false); // the label on the next case
  });
});

describe("casesWithoutCode", () => {
  it("names cases with nothing on them, only when labels are in use", () => {
    const u: UnreadCode = { kind: "barcode", case: "1-2", quad: box(0, 0, 1, 1) };
    expect(casesWithoutCode(["1-1", "1-2", "1-3"], [code("A", "1-1")], [u])).toEqual(["1-3"]);
    expect(casesWithoutCode(["1-1", "1-2"], [], [])).toEqual([]);
    expect(casesWithoutCode(["1-1", "1-2"], [code("A", null)], [])).toEqual([]);
  });
});

describe("codeLetter", () => {
  it("letters codes A, B...", () => {
    expect([0, 1, 25, 26].map(codeLetter)).toEqual(["A", "B", "Z", "27"]);
  });
});

describe("groupCodes case order", () => {
  it("lists a code's cases in natural order, whatever order they were read in", () => {
    const read = ["Left side 2", "Left side 1", "Back 10", "Back 2", "2-1", "1-10", "1-2"].map((c) => code("A", c));
    expect(groupCodes(read)[0].cases).toEqual(["1-2", "1-10", "2-1", "Back 2", "Back 10", "Left side 1", "Left side 2"]);
  });
});
