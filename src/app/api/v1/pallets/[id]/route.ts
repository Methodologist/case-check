/**
 * GET /api/v1/pallets/<id or label>: the pallet's map, its checks in the order they happened,
 * layer by layer with the slots that had problems. Auth: an access key or a signed-in browser.
 */
import { palletReport } from "@/lib/assistant/tools";
import { apiJson, readerFor } from "@/lib/backend/reader";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/pallets/[id]">) {
  const { id } = await ctx.params;
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  let ref = id;
  try {
    ref = decodeURIComponent(id); // labels with spaces or other escaped characters
  } catch {
    // A stray "%": use it as sent.
  }
  const report = await palletReport(reader.source, ref.slice(0, 100));
  if (!report) return apiJson(404, { error: "No such pallet." });
  return apiJson(200, { pallet: report.pallet, summary: report.summary, layers: report.layers, otherChecks: report.otherChecks });
}
