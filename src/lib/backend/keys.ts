/**
 * Access keys for the assistant connector and the read API.
 *
 * A key is "cck_" plus 32 random bytes (base64url). Only its SHA-256 hash is stored (`api_keys`),
 * with its first characters so the owner can tell keys apart; the key itself is shown once, when it
 * is made. A request presents it as `Authorization: Bearer <key>`.
 *
 * Checking a key needs the server's admin role (a key belongs to someone who isn't signed in on
 * this request), which bypasses row-level security. So the lookup is by hash only, and whatever
 * reads data for the key must filter on the owner it returns (db-source.ts does).
 */
import { createClient, type BackendClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { backendEnv } from "./server";

export const KEY_PREFIX = "cck_";
const KEY_SHAPE = /^cck_[A-Za-z0-9_-]{43}$/;

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new random key, its hash and its shown prefix. */
export async function newKey(): Promise<{ key: string; hash: string; prefix: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const key = KEY_PREFIX + Buffer.from(bytes).toString("base64url");
  return { key, hash: await sha256Hex(key), prefix: key.slice(0, 10) };
}

/** The key in an `Authorization: Bearer` header, if it looks like one of ours. */
export function bearerKey(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m && KEY_SHAPE.test(m[1]) ? m[1] : null;
}

let admin: BackendClient | undefined;

/** The server's admin client (bypasses row-level security). Server code only. */
export function adminClient(): BackendClient | null {
  const env = backendEnv();
  if (!env) return null;
  admin ??= createClient(env.url, { awsCredentialsProvider: fromNodeProviderChain() });
  return admin;
}

export type KeyCheck = { ok: true; ownerId: string; keyId: string; db: BackendClient } | { ok: false; status: 401 | 503; error: string };

/** Who a presented key belongs to, or why it was refused. Marks the key as just used. */
export async function checkKey(key: string): Promise<KeyCheck> {
  const db = adminClient();
  if (!db) return { ok: false, status: 503, error: "This server has no backend." };
  const hash = await sha256Hex(key);
  const { data, error } = await db.from("api_keys").select("id, owner_id, revoked_at").eq("key_hash", hash).maybeSingle();
  if (error) {
    console.error("access key lookup failed", error);
    return { ok: false, status: 503, error: "Couldn't check the key. Try again." };
  }
  const row = data as { id: string; owner_id: string; revoked_at: string | null } | null;
  if (!row || row.revoked_at) return { ok: false, status: 401, error: "Unknown or revoked key." };
  // Best effort: a failed timestamp shouldn't refuse a good key.
  await db.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", row.id).then(
    () => undefined,
    () => undefined,
  );
  return { ok: true, ownerId: row.owner_id, keyId: row.id, db };
}
