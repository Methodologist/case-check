import { describe, expect, it } from "vitest";
import { demoView } from "./demo-source";
import type { LineCheck, LinePallet, LineSource } from "./types";

const pallet = (id: string, archived = false): LinePallet => ({
  id,
  label: id,
  flow: "build",
  patternId: null,
  layersPlanned: 3,
  size: null,
  startedAt: "2026-12-20T10:00:00.000Z",
  finishedAt: null,
  archivedAt: archived ? "2026-12-21T10:00:00.000Z" : null,
  sessionId: null,
});

const check = (id: string, palletId: string | null): LineCheck =>
  ({ id, palletId, kind: "layer", verdict: "pass", capturedAt: "2026-12-20T10:00:00.000Z", layer: 1, summary: "", findings: [], casesFound: 4 }) as unknown as LineCheck;

const owner: LineSource = {
  isSample: false,
  listPallets: async () => [pallet("shown"), pallet("archived", true)],
  getPallet: async (id) => pallet(id, id === "archived"),
  listChecks: async () => [check("a", "shown"), check("b", "archived"), check("c", null)],
  getCheck: async (id) => ({ a: check("a", "shown"), b: check("b", "archived"), c: check("c", null) })[id] ?? null,
};

describe("the demo's view of an owner's records", () => {
  it("shows pallets that aren't archived, and only their checks", async () => {
    const demo = demoView(owner);
    expect((await demo.listPallets()).map((p) => p.id)).toEqual(["shown"]);
    expect((await demo.listChecks()).map((c) => c.id)).toEqual(["a"]);
  });

  it("finds nothing outside it, even by id", async () => {
    const demo = demoView(owner);
    expect(await demo.getPallet("archived")).toBeNull();
    expect(await demo.getCheck("b")).toBeNull(); // on an archived pallet
    expect(await demo.getCheck("c")).toBeNull(); // saved without a pallet
    expect((await demo.getCheck("a"))?.id).toBe("a");
  });
});
