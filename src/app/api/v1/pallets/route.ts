/**
 * GET /api/v1/pallets: pallets, newest first, with how many of their checks passed, failed or
 * need review. Auth: an access key or a signed-in browser.
 */
import { listPallets } from "@/lib/assistant/tools";
import { apiJson, readerFor } from "@/lib/backend/reader";

export async function GET(request: Request) {
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;
  try {
    const { pallets } = await listPallets(reader.source);
    return apiJson(200, { pallets });
  } catch (e) {
    console.error("v1 pallets failed", e);
    return apiJson(502, { error: "The pallets couldn't be loaded." });
  }
}
