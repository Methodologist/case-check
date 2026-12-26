/**
 * GET /api/demo/checks/<id>/photo or /found: a picture for the read-only demo. Only a check the demo shows (the
 * demo owner's, on a pallet that isn't archived) is served; anything else is 404, whether or not it exists.
 */
import { getPhoto } from "@/lib/backend/photos";
import { demoViewer } from "@/lib/backend/viewer";

const notFound = () => new Response("Not found", { status: 404, headers: { "x-robots-tag": "noindex" } });

export async function GET(request: Request, ctx: RouteContext<"/api/demo/checks/[id]/[file]">) {
  const { id, file } = await ctx.params;
  if (file !== "photo" && file !== "found") return notFound();
  const viewer = demoViewer();
  const row = viewer && (await viewer.checkRow(id));
  const key = file === "photo" ? row?.photo_key : row?.overlay_key;
  if (!key) return notFound();
  const bytes = await getPhoto(key);
  if (!bytes) return notFound();
  return new Response(bytes as BodyInit, {
    headers: {
      "content-type": "image/jpeg",
      "x-robots-tag": "noindex",
      // As /api/checks: the photo never changes, and a picture of what was found with its version is that picture for good.
      "cache-control":
        file === "photo" ? "public, max-age=3600" : new URL(request.url).searchParams.has("v") ? "public, max-age=31536000, immutable" : "no-cache",
    },
  });
}
