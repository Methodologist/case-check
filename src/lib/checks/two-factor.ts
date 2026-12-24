/** What the two-factor pages send, and what the sign-in service's refusals mean in plain words. */
import { z } from "zod";

const password = z.string().min(1).max(200);
/** A code as typed: apps show it as "123 456". */
export const appCode = z
  .string()
  .transform((c) => c.replace(/\s/g, ""))
  .pipe(z.string().regex(/^\d{6}$/));

export const twoFactorInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), password }),
  z.object({ action: z.literal("confirm"), code: appCode }),
  z.object({ action: z.literal("backupCodes"), password }),
  z.object({ action: z.literal("turnOff"), password }),
]);
export type TwoFactorInput = z.input<typeof twoFactorInput>;

export const TWO_FACTOR_ERRORS: Record<string, string> = {
  INVALID_CODE: "That code didn't match. Codes change every 30 seconds, so try the one showing now.",
  INVALID_BACKUP_CODE: "That backup code isn't right, or was already used.",
  INVALID_TWO_FACTOR_COOKIE: "That took too long. Sign in with your password again.",
  ACCOUNT_TEMPORARILY_LOCKED: "Too many wrong codes. Wait 15 minutes, then try again.",
  INVALID_PASSWORD: "That password isn't right.",
  UNREACHABLE: "The sign-in server can't be reached. Try again in a moment.",
  "429": "Too many tries. Wait a minute, then try again.",
};

export const twoFactorError = (code: string): string => TWO_FACTOR_ERRORS[code] ?? `That didn't work (${code}).`;

/** The key inside an authenticator link, in groups of four, for typing in by hand. */
export function setupKey(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret") ?? "";
  return secret.replace(/(.{4})(?=.)/g, "$1 ");
}
