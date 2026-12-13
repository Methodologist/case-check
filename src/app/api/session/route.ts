/** GET /api/session: whether this browser is signed in, so the camera page can offer "Save check". */
import { photosConfigured } from "@/lib/backend/photos";
import { backendEnv, getSignedIn } from "@/lib/backend/server";

export async function GET() {
  const user = await getSignedIn();
  return Response.json(
    { backend: backendEnv() !== null && photosConfigured(), signedIn: user !== null },
    { headers: { "cache-control": "no-store" } },
  );
}
