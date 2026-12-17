import { describe, expect, it } from "vitest";
import type { BackendClient } from "@aws-amplifygen3/backend-client-js";
import { dbSource, isUuid } from "./db-source";

const PALLET = "11111111-1111-4111-8111-aaaaaaaaaaaa";

/** A stand-in for the Data API client that records each query's filters. */
function fakeDb(rows: Record<string, unknown[]>) {
  const queries: { table: string; filters: [string, string, unknown][] }[] = [];
  const db = {
    from(table: string) {
      const q = { table, filters: [] as [string, string, unknown][] };
      queries.push(q);
      const builder = {
        select: () => builder,
        eq: (c: string, v: unknown) => (q.filters.push(["eq", c, v]), builder),
        gte: (c: string, v: unknown) => (q.filters.push(["gte", c, v]), builder),
        lt: (c: string, v: unknown) => (q.filters.push(["lt", c, v]), builder),
        order: () => builder,
        limit: () => Promise.resolve({ data: rows[table] ?? [], error: null }),
        maybeSingle: () => Promise.resolve({ data: (rows[table] ?? [])[0] ?? null, error: null }),
      };
      return builder;
    },
  };
  return { db: db as unknown as BackendClient, queries };
}

const checkRow = {
  id: "22222222-2222-4222-8222-bbbbbbbbbbbb",
  captured_at: "2026-12-15T08:05:00+00:00",
  kind: "layer",
  layer: 2,
  verdict: "fail",
  summary: "Layer 2: slot 3 empty",
  cases_found: 9,
  findings: [{ code: "case_missing", verdict: "fail", detail: "Slot 3 empty", slot: 3 }],
  details: null,
  photo_key: "checks/x/photo.jpg",
  overlay_key: null,
  pallet_id: PALLET,
};

describe("dbSource", () => {
  it("filters every query on the owner when reading for a key", async () => {
    const { db, queries } = fakeDb({ checks: [checkRow], pallets: [] });
    const source = dbSource(db, "owner-1");
    await source.listChecks({ kind: "layer", from: "2026-12-15T00:00:00Z", palletId: PALLET });
    await source.getCheck(checkRow.id);
    await source.listPallets();
    await source.getPallet(PALLET);
    expect(queries).toHaveLength(4);
    for (const q of queries) expect(q.filters).toContainEqual(["eq", "owner_id", "owner-1"]);
  });

  it("leaves the owner to row-level security when reading as the signed-in user", async () => {
    const { db, queries } = fakeDb({ checks: [checkRow] });
    await dbSource(db).listChecks();
    expect(queries[0].filters.some(([, c]) => c === "owner_id")).toBe(false);
  });

  it("turns rows into the common shape", async () => {
    const { db } = fakeDb({ checks: [checkRow] });
    const [c] = await dbSource(db, "owner-1").listChecks();
    expect(c).toMatchObject({ id: checkRow.id, kind: "layer", layer: 2, verdict: "fail", palletId: PALLET, hasPhoto: true, sample: false, details: {} });
    expect(c.capturedAt).toBe("2026-12-15T08:05:00.000Z");
  });

  it("answers ids that aren't UUIDs without asking the database", async () => {
    const { db, queries } = fakeDb({});
    const source = dbSource(db, "owner-1");
    expect(await source.getCheck("c-1001-001")).toBeNull();
    expect(await source.getPallet("P-1001")).toBeNull();
    expect(await source.listChecks({ palletId: "P-1001" })).toEqual([]);
    expect(queries).toHaveLength(0);
    expect(isUuid(PALLET)).toBe(true);
  });
});
