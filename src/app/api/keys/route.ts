/**
 * GET  /api/keys: the signed-in user's access keys (names, first characters, when last used).
 * POST /api/keys: make a key. Body {"name": "...", "code": "123456"}; the authenticator code is
 * needed when the user has two-factor on, because a key then works without one. The key is in this
 * one response and never again: only its SHA-256 hash is stored.
 * As the signed-in user, so row-level security keeps each user to their own keys.
 */
import { newKey } from "@/lib/backend/keys";
import { getSignedIn } from "@/lib/backend/server";
import { confirmCode, twoFactorOn } from "@/lib/backend/two-factor";
import { KEY_COLUMNS, newKeyInput, toAccessKey } from "@/lib/checks/settings";
import { appCode, twoFactorError } from "@/lib/checks/two-factor";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export async function GET() {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to see your keys." });
  const { data, error } = await user.db.from("api_keys").select(KEY_COLUMNS).order("created_at", { ascending: false }).limit(100);
  if (error) return json(502, { error: "The keys couldn't be loaded." });
  return json(200, { keys: (data ?? []).map(toAccessKey) });
}

export async function POST(request: Request) {
  const user = await getSignedIn();
  if (!user) return json(401, { error: "Sign in to make a key." });
  const parsed = newKeyInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "Give the key a name (up to 60 characters)." });
  const secured = await twoFactorOn();
  if (secured === null) return json(502, { error: "Your sign-in settings couldn't be read, so no key was made. Try again." });
  if (secured) {
    const code = appCode.safeParse(parsed.data.code);
    if (!code.success) return json(403, { error: "Two-factor is on: enter the 6-digit code from your authenticator app." });
    const wrong = await confirmCode(code.data);
    if (wrong) return json(403, { error: twoFactorError(wrong) });
  }
  const { key, hash, prefix } = await newKey();
  const { data, error } = await user.db
    .from("api_keys")
    .insert({ name: parsed.data.name, key_hash: hash, prefix })
    .select(KEY_COLUMNS)
    .single();
  if (error || !data) {
    console.error("make key failed", error?.code);
    return json(502, { error: "The key couldn't be made. Try again." });
  }
  return json(201, { key, accessKey: toAccessKey(data) });
}
