/**
 * Who is reading, for the read API: an access key ("Authorization: Bearer cck_...") or a signed-in
 * browser. Either way the result reads only that owner's records. With a key the client is the
 * service role, which skips row-level security, so the owner filter in dbSource is what keeps
 * each key to its owner's rows.
 */
import type { BackendClient } from "@aws-amplifygen3/backend-client-js";
import { dbSource } from "@/lib/records/db-source";
import type { LineSource } from "@/lib/records/types";
import { bearerKey, checkKey } from "./keys";
import { getSignedIn } from "./server";

export interface Reader {
  source: LineSource;
  db: BackendClient;
  /** Set for key access: queries made with `db` directly must filter on it. */
  ownerId: string | null;
}

export const apiJson = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

export async function readerFor(request: Request): Promise<Reader | Response> {
  if (request.headers.has("authorization")) {
    const key = bearerKey(request);
    const refuse = (status: number, error: string) =>
      apiJson(status, { error }, status === 401 ? { "www-authenticate": 'Bearer realm="case-check"' } : {});
    if (!key) return refuse(401, "Send the key as 'Authorization: Bearer cck_...'.");
    const checked = await checkKey(key);
    if (!checked.ok) return refuse(checked.status, checked.error);
    return { source: dbSource(checked.db, checked.ownerId), db: checked.db, ownerId: checked.ownerId };
  }
  const user = await getSignedIn();
  if (!user) return apiJson(401, { error: "Sign in, or send an access key made on the settings page." }, { "www-authenticate": 'Bearer realm="case-check"' });
  return { source: dbSource(user.db), db: user.db, ownerId: null };
}
