/**
 * POST /api/two-factor: the signed-in user's own two-factor sign-in. Body {"action": ...}:
 * "start" (password) gives the authenticator link and backup codes, "confirm" (code) turns it on,
 * "backupCodes" (password) replaces the backup codes, "turnOff" (password) turns it off.
 * The link and codes are secrets: they are in this one response, never stored or logged here.
 */
import { getSignedIn } from "@/lib/backend/server";
import { confirmCode, newBackupCodes, startTwoFactor, turnOffTwoFactor, twoFactorOn } from "@/lib/backend/two-factor";
import { twoFactorError, twoFactorInput } from "@/lib/checks/two-factor";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (code: string) => json(code === "UNREACHABLE" ? 502 : 400, { error: twoFactorError(code) });

export async function POST(request: Request) {
  if (!(await getSignedIn())) return json(401, { error: "Sign in to change this." });
  const parsed = twoFactorInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, { error: "Enter your password, or the 6 digits from the app." });
  const input = parsed.data;
  switch (input.action) {
    case "start": {
      // Starting again would replace the secret a working authenticator app holds.
      const on = await twoFactorOn();
      if (on === null) return refuse("UNREACHABLE");
      if (on) return json(409, { error: "Two-factor is already on. Turn it off first to set up another app." });
      const r = await startTwoFactor(input.password);
      return "error" in r ? refuse(r.error) : json(200, r);
    }
    case "confirm": {
      const error = await confirmCode(input.code);
      return error ? refuse(error) : json(200, { on: true });
    }
    case "backupCodes": {
      const r = await newBackupCodes(input.password);
      return "error" in r ? refuse(r.error) : json(200, r);
    }
    case "turnOff": {
      const error = await turnOffTwoFactor(input.password);
      return error ? refuse(error) : json(200, { on: false });
    }
  }
}
