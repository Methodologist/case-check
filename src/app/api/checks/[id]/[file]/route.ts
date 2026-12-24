/**
 * GET /api/checks/<id>/photo or /api/checks/<id>/found: one of a saved check's pictures. The row
 * is read as the signed-in user, so row-level security only finds checks they own; anyone else
 * gets 404 whether or not the check exists.
 */
import { getPhoto } from "@/lib/backend/photos";
import { getSignedIn } from "@/lib/backend/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request, ctx: RouteContext<"/api/checks/[id]/[file]">) {
  const { id, file } = await ctx.params;
  if (!UUID.test(id) || (file !== "photo" && file !== "found")) return new Response("Not found", { status: 404 });
  const user = await getSignedIn();
  if (!user) return new Response("Sign in to see saved photos.", { status: 401 });

  const { data } = await user.db.from("checks").select("photo_key, overlay_key").eq("id", id).maybeSingle();
  const row = data as { photo_key: string | null; overlay_key: string | null } | null;
  const key = file === "photo" ? row?.photo_key : row?.overlay_key;
  if (!key) return new Response("Not found", { status: 404 });
  const bytes = await getPhoto(key);
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(bytes as BodyInit, {
    headers: {
      "content-type": "image/jpeg",
      // The photo never changes. What was found on it is drawn again when it is re-checked, under a new key:
      // a link with its version (?v=, see pictureUrl) always means that one picture, so it is kept for good;
      // one without is asked for again each time, so it is never an older picture.
      "cache-control":
        file === "photo" ? "private, max-age=86400, immutable" : new URL(request.url).searchParams.has("v") ? "private, max-age=31536000, immutable" : "private, no-cache",
    },
  });
}
