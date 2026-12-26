import { describe, expect, it } from "vitest";
import { caseSizeLabel, deleteConfirmed, nextLabel } from "./pallets";

const at = new Date(2026, 11, 20, 19, 31, 7);

describe("nextLabel", () => {
  it("keeps the name and swaps in a new timestamp", () => {
    expect(nextLabel("Line A-1220-1902", "build", at)).toBe("Line A-1220-1931");
    expect(nextLabel("OUT-1220-1902", "build", at)).toBe("OUT-1220-1931");
  });

  it("adds a timestamp to a plain name, so it can be used again", () => {
    expect(nextLabel("Line A", "build", at)).toBe("Line A-1220-1931");
  });

  it("adds seconds when the minute would repeat the label", () => {
    expect(nextLabel("Line A-1220-1931", "build", at)).toBe("Line A-1220-193107");
    expect(nextLabel("Line A-1220-193107", "build", at)).toBe("Line A-1220-1931");
  });

  it("starts from the default when there is no name, and stays within 60 characters", () => {
    expect(nextLabel("", "breakdown", at)).toBe("IN-1220-1931");
    expect(nextLabel("x".repeat(60), "build", at).length).toBeLessThanOrEqual(60);
  });
});

import { palletUpdate } from "./pallets";

describe("palletUpdate", () => {
  it("accepts finishing, archiving, or both, and refuses an empty change", () => {
    expect(palletUpdate.safeParse({ closed: true }).success).toBe(true);
    expect(palletUpdate.safeParse({ archived: false }).success).toBe(true);
    expect(palletUpdate.safeParse({ archived: true, closed: true }).success).toBe(true);
    expect(palletUpdate.safeParse({}).success).toBe(false);
    expect(palletUpdate.safeParse({ archived: "yes" }).success).toBe(false);
  });
});

import type { LinePallet } from "@/lib/records/types";
import { palletBase, savedPallets, sessionsOf, sessionStamp } from "./pallets";

const session = (id: string, label: string, startedAt: string, over: Partial<LinePallet> = {}): LinePallet => ({
  id,
  label,
  flow: "build",
  patternId: null,
  layersPlanned: 3,
  startedAt,
  finishedAt: "2026-12-20T23:00:00Z",
  archivedAt: null, size: null, sessionId: null,
  ...over,
});

describe("saved pallets and their sessions", () => {
  it("reads the reusable name and the session's timestamp from a label", () => {
    expect(palletBase("Line A-1220-1931")).toBe("Line A");
    expect(sessionStamp("Line A-1220-1931")).toBe("1220-1931");
    expect(palletBase("Line A")).toBe("Line A");
    expect(sessionStamp("Line A")).toBe("");
  });

  it("groups sessions by name and type, newest first, with the one in progress", () => {
    const groups = savedPallets([
      session("1", "Line A-1220-1800", "2026-12-20T18:00:00Z"),
      session("2", "Line A-1220-1931", "2026-12-20T19:31:00Z", { finishedAt: null, layersPlanned: 4 }),
      session("3", "line a-1219-0900", "2026-12-19T09:00:00Z"),
      session("4", "Line A-1220-1000", "2026-12-20T10:00:00Z", { flow: "breakdown" }),
      session("5", "Line A-1218-0800", "2026-12-18T08:00:00Z", { archivedAt: "2026-12-19T00:00:00Z" }),
    ]);
    expect(groups.map((g) => [g.name, g.flow, g.pallets.map((s) => s.id)])).toEqual([
      ["Line A", "build", ["2", "1", "3"]],
      ["Line A", "breakdown", ["4"]],
    ]);
    expect(groups[0].open?.id).toBe("2");
    expect(groups[0].layersPlanned).toBe(4); // the newest session's settings carry forward
    expect(groups[1].open).toBeNull();
  });
});

describe("deleteConfirmed", () => {
  it("needs the whole word, however it was capitalised or spaced", () => {
    for (const t of ["delete", "Delete", " DELETE "]) expect(deleteConfirmed(t)).toBe(true);
    for (const t of ["", " ", "delet", "deleted", "yes", "delete it"]) expect(deleteConfirmed(t)).toBe(false);
  });
});

describe("sessionsOf", () => {
  it("puts pallets of one run together in the order they were started, newest session first", () => {
    const run = (id: string, at: string, sessionId: string | null = null) => session(id, `Line A-${id}`, `2026-12-20T${at}:00Z`, { sessionId });
    // Newest first, as the database lists them; "old" was made before sessions.
    const groups = sessionsOf([run("b2", "12:00", "b1"), run("b1", "11:00"), run("a3", "10:00", "a1"), run("a2", "09:30", "a1"), run("old", "08:00")]);
    expect(groups.map((g) => [g.id, g.startedAt.slice(11, 16), g.pallets.map((p) => p.id)])).toEqual([
      ["b1", "11:00", ["b1", "b2"]],
      ["a1", "09:30", ["a2", "a3"]], // still one session after its first pallet was deleted
      ["old", "08:00", ["old"]],
    ]);
  });
});

describe("case size", () => {
  it("takes whole millimetres, or null to clear it", () => {
    expect(palletUpdate.safeParse({ caseSize: { lengthMm: 286, widthMm: 152, heightMm: 222 } }).success).toBe(true);
    expect(palletUpdate.safeParse({ caseSize: null }).success).toBe(true);
    expect(palletUpdate.safeParse({ caseSize: { lengthMm: 285.75, widthMm: 152, heightMm: 222 } }).success).toBe(false);
    expect(palletUpdate.safeParse({ caseSize: { lengthMm: 286, widthMm: 152 } }).success).toBe(false);
    expect(palletUpdate.safeParse({ caseSize: { lengthMm: 5, widthMm: 152, heightMm: 222 } }).success).toBe(false);
  });

  it("reads length × width × height", () => {
    expect(caseSizeLabel({ lengthMm: 286, widthMm: 152, heightMm: 222 })).toBe("286 × 152 × 222 mm");
  });
});

import { newPalletInput, typedCaseSize } from "./pallets";

describe("case size when starting a pallet", () => {
  it("is taken with a new pallet, in whole millimetres, and is optional for other callers", () => {
    const base = { label: "Line A", flow: "build" };
    expect(newPalletInput.parse({ ...base, caseSize: { lengthMm: 286, widthMm: 222, heightMm: 152 } }).caseSize).toEqual({ lengthMm: 286, widthMm: 222, heightMm: 152 });
    expect(newPalletInput.parse(base).caseSize).toBeNull();
    expect(newPalletInput.safeParse({ ...base, caseSize: { lengthMm: 286, widthMm: 222 } }).success).toBe(false);
  });

  it("rounds typed decimals and waits for all three sides", () => {
    expect(typedCaseSize("285.75", "222.25", "152.4")).toEqual({ size: { lengthMm: 286, widthMm: 222, heightMm: 152 }, rounded: true });
    expect(typedCaseSize("286", "222", "152")).toEqual({ size: { lengthMm: 286, widthMm: 222, heightMm: 152 }, rounded: false });
    expect(typedCaseSize("286", "", "152").size).toBeNull();
    expect(typedCaseSize("286", "222", "5").size).toBeNull();
  });

  it("carries a saved pallet's case size from its newest session that has one", () => {
    const at = (id: string, label: string, startedAt: string, caseSize: LinePallet["caseSize"]): LinePallet => ({
      id, label, flow: "build", patternId: null, layersPlanned: 3, size: null, caseSize, startedAt, finishedAt: startedAt, archivedAt: null, sessionId: null,
    });
    const [g] = savedPallets([
      at("1", "Line A-1220-1800", "2026-12-20T18:00:00Z", null),
      at("2", "Line A-1219-1800", "2026-12-19T18:00:00Z", { lengthMm: 286, widthMm: 222, heightMm: 152 }),
    ]);
    expect(g.caseSize).toEqual({ lengthMm: 286, widthMm: 222, heightMm: 152 });
    expect(savedPallets([at("3", "Line B-1220-1800", "2026-12-20T18:00:00Z", undefined)])[0].caseSize).toBeNull();
  });
});
