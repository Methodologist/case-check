import { describe, expect, it } from "vitest";
import { checksCsv, csvCell, lineSignal } from "./export";
import type { LineCheck, LinePallet } from "./types";

const check = (over: Partial<LineCheck> = {}): LineCheck => ({
  id: "c1",
  kind: "case",
  verdict: "pass",
  capturedAt: "2026-12-15T10:00:00.000Z",
  palletId: null,
  layer: null,
  summary: "All good.",
  findings: [],
  casesFound: 1,
  hasPhoto: true,
  hasOverlay: false,
  sample: false,
  details: {},
  ...over,
});

describe("csvCell", () => {
  it("leaves plain values alone and blanks nulls", () => {
    expect(csvCell("abc")).toBe("abc");
    expect(csvCell(3)).toBe("3");
    expect(csvCell(null)).toBe("");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("defuses text a spreadsheet would run as a formula", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("-1+2")).toBe("'-1+2");
    // Numbers stay numbers.
    expect(csvCell(-1)).toBe("-1");
  });
});

describe("checksCsv", () => {
  it("writes a header and one row per check, with the pallet's label and stage", () => {
    const pallets = new Map<string, LinePallet>([
      ["p1", { id: "p1", label: "IN-3", flow: "breakdown", patternId: null, layersPlanned: null, startedAt: "2026-12-15T09:00:00.000Z", finishedAt: null, archivedAt: null, size: null, sessionId: null }],
    ]);
    const csv = checksCsv(
      [check({ palletId: "p1", verdict: "fail", findings: [{ code: "damage", verdict: "fail", detail: "Corner crushed, 12 mm" }] })],
      pallets,
    );
    const [header, row, end] = csv.split("\r\n");
    expect(header).toBe("id,captured_at,kind,stage,verdict,pallet,layer,cases_found,reasons,summary");
    expect(row).toBe("c1,2026-12-15T10:00:00.000Z,case,case after picking,fail,IN-3,,1,\"Corner crushed, 12 mm\",All good.");
    expect(end).toBe("");
  });
});

describe("lineSignal", () => {
  const now = Date.parse("2026-12-15T10:01:00.000Z");

  it("maps the newest verdict to PASS, HOLD or REJECT", () => {
    expect(lineSignal(check(), now).signal).toBe("PASS");
    expect(lineSignal(check({ verdict: "review" }), now).signal).toBe("HOLD");
    expect(lineSignal(check({ verdict: "fail" }), now).signal).toBe("REJECT");
    expect(lineSignal(check(), now).ageSeconds).toBe(60);
  });

  it("reads IDLE with nothing recent", () => {
    expect(lineSignal(null, now)).toMatchObject({ signal: "IDLE", check: null });
    expect(lineSignal(check({ verdict: "fail" }), now, 30).signal).toBe("IDLE");
  });
});
