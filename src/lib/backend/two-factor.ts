/**
 * Two-factor sign-in with an authenticator app (Google Authenticator or any other that shows
 * 6-digit codes). Each user turns it on for themselves in Settings; the sign-in service holds the
 * secret and checks the codes. Server code only.
 */
import { cookies } from "next/headers";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { appCode } from "@/lib/checks/two-factor";
import { authPost, backendEnv } from "./server";

/** Whether the signed-in user has two-factor on; null if that couldn't be read (treat as "don't know", never as off). */
export async function twoFactorOn(): Promise<boolean | null> {
  const env = backendEnv();
  if (!env) return null;
  const auth = createServerAuth({ baseUrl: `${env.url}/auth`, publishableKey: env.key, cookies: await cookies() });
  const { data, error } = await auth.getUser();
  return error || !data.user ? null : data.user.twoFactorEnabled === true;
}

/** Starts setup: the link for the authenticator app and ten backup codes. Nothing is on until a first code is confirmed. */
export async function startTwoFactor(password: string): Promise<{ uri: string; backupCodes: string[] } | { error: string }> {
  const a = await authPost("/two-factor/enable", { password });
  if (!a.ok) return { error: a.error };
  const { totpURI, backupCodes } = a.body;
  if (typeof totpURI !== "string" || !Array.isArray(backupCodes)) return { error: "UNEXPECTED_ANSWER" };
  return { uri: totpURI, backupCodes: backupCodes.map(String) };
}

/** Checks an app code for the signed-in user: the first one turns two-factor on, later ones prove it's still them. Null when right. */
export async function confirmCode(code: string): Promise<string | null> {
  const a = await authPost("/two-factor/verify-totp", { code });
  return a.ok ? null : a.error;
}

export async function newBackupCodes(password: string): Promise<{ backupCodes: string[] } | { error: string }> {
  const a = await authPost("/two-factor/generate-backup-codes", { password });
  if (!a.ok) return { error: a.error };
  return Array.isArray(a.body.backupCodes) ? { backupCodes: a.body.backupCodes.map(String) } : { error: "UNEXPECTED_ANSWER" };
}

export async function turnOffTwoFactor(password: string): Promise<string | null> {
  const a = await authPost("/two-factor/disable", { password });
  return a.ok ? null : a.error;
}

/** Finishes a sign-in that needs a second step. Null when right (the session is set), else why not. */
export async function verifySecondStep(method: "app" | "backup", typed: string, trustDevice: boolean): Promise<string | null> {
  const code = method === "app" ? appCode.safeParse(typed).data : typed.trim();
  if (!code) return method === "app" ? "INVALID_CODE" : "INVALID_BACKUP_CODE";
  const a = await authPost(method === "app" ? "/two-factor/verify-totp" : "/two-factor/verify-backup-code", { code, trustDevice });
  return a.ok ? null : a.error;
}
