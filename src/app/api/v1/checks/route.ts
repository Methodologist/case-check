/**
 * GET /api/v1/checks: saved checks, newest first, for other systems.
 * Query: kind (case|layer|pallet), verdict (pass|review|fail), pallet (id or label),
 * from / to (ISO 8601), limit (1-5000, default 500), format (json|csv).
 * Auth: "Authorization: Bearer cck_..." (a key from the settings page) or a signed-in browser.
 */
import { findPallet } from "@/lib/assistant/tools";
import { apiJson, readerFor } from "@/lib/backend/reader";
import { checksCsv } from "@/lib/records/export";
import { z } from "zod";

const query = z.object({
  kind: z.enum(["case", "layer", "pallet"]).optional(),
  verdict: z.enum(["pass", "review", "fail"]).optional(),
  pallet: z.string().trim().min(1).max(100).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
  format: z.enum(["json", "csv"]).default("json"),
});

export async function GET(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return apiJson(400, { error: "Bad query.", issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`) });
  const q = parsed.data;

  let palletId: string | undefined;
  if (q.pallet) {
    const p = await findPallet(reader.source, q.pallet);
    if (!p) return apiJson(404, { error: `No pallet "${q.pallet}".` });
    palletId = p.id;
  }
  try {
    const [checks, pallets] = await Promise.all([
      reader.source.listChecks({ kind: q.kind, verdict: q.verdict, palletId, from: q.from, to: q.to }),
      reader.source.listPallets(),
    ]);
    const rows = checks.slice(0, q.limit);
    const byId = new Map(pallets.map((p) => [p.id, p]));
    if (q.format === "csv") {
      const day = new Date().toISOString().slice(0, 10);
      return new Response(checksCsv(rows, byId), {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="checks-${day}.csv"`,
          "cache-control": "no-store",
        },
      });
    }
    return apiJson(200, {
      checks: rows.map((c) => ({
        ...c,
        pallet: c.palletId ? (byId.get(c.palletId)?.label ?? null) : null,
        photo: c.hasPhoto ? `/api/v1/checks/${c.id}/photo` : null,
        found: c.hasOverlay ? `/api/v1/checks/${c.id}/found` : null,
      })),
      truncated: checks.length > rows.length,
    });
  } catch (e) {
    console.error("v1 checks failed", e);
    return apiJson(502, { error: "The checks couldn't be loaded." });
  }
}
