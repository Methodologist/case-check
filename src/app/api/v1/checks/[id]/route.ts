/**
 * GET /api/v1/checks/<id>: one saved check with everything measured. 404 for anyone but its owner.
 * Auth: an access key or a signed-in browser.
 */
import { apiJson, readerFor } from "@/lib/backend/reader";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/checks/[id]">) {
  const { id } = await ctx.params;
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  const check = await reader.source.getCheck(id);
  if (!check) return apiJson(404, { error: "No such check." });
  const pallet = check.palletId ? await reader.source.getPallet(check.palletId) : null;
  return apiJson(200, {
    check: {
      ...check,
      pallet,
      photo: check.hasPhoto ? `/api/v1/checks/${check.id}/photo` : null,
      found: check.hasOverlay ? `/api/v1/checks/${check.id}/found` : null,
    },
  });
}
