/**
 * GET /api/v1/checks/<id>/photo or .../found: a saved check's photo, or the photo with what was
 * found drawn on it (JPEG). Auth: an access key or a signed-in browser. With a key the row is read
 * with the service role, so the query filters on the key's owner itself.
 */
import { getPhoto } from "@/lib/backend/photos";
import { readerFor } from "@/lib/backend/reader";
import { isUuid } from "@/lib/records/db-source";

export async function GET(request: Request, ctx: RouteContext<"/api/v1/checks/[id]/[file]">) {
  const { id, file } = await ctx.params;
  if (!isUuid(id) || (file !== "photo" && file !== "found")) return new Response("Not found", { status: 404 });
  const reader = await readerFor(request);
  if (reader instanceof Response) return reader;

  let q = reader.db.from("checks").select("photo_key, overlay_key").eq("id", id);
  if (reader.ownerId) q = q.eq("owner_id", reader.ownerId);
  const { data } = await q.maybeSingle();
  const row = data as { photo_key: string | null; overlay_key: string | null } | null;
  const key = file === "photo" ? row?.photo_key : row?.overlay_key;
  if (!key) return new Response("Not found", { status: 404 });
  const bytes = await getPhoto(key);
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(bytes as BodyInit, {
    headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400, immutable" },
  });
}
