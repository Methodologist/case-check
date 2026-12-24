import { describe, expect, it } from "vitest";
import { setupKey, twoFactorError, twoFactorInput } from "./two-factor";

describe("twoFactorInput", () => {
  it("takes a code the way apps show it, and nothing but six digits", () => {
    expect(twoFactorInput.parse({ action: "confirm", code: " 123 456 " })).toEqual({ action: "confirm", code: "123456" });
    for (const code of ["12345", "1234567", "12345a", ""]) expect(twoFactorInput.safeParse({ action: "confirm", code }).success).toBe(false);
  });

  it("needs the password to start, renew codes or turn off", () => {
    for (const action of ["start", "backupCodes", "turnOff"]) {
      expect(twoFactorInput.safeParse({ action }).success).toBe(false);
      expect(twoFactorInput.safeParse({ action, password: "x" }).success).toBe(true);
    }
  });
});

it("groups the setup key for typing", () => {
  expect(setupKey("otpauth://totp/Case%20check:a%40b.c?secret=ABCDEFGHIJ&issuer=Case+check")).toBe("ABCD EFGH IJ");
});

it("explains refusals, and names one it doesn't know", () => {
  expect(twoFactorError("ACCOUNT_TEMPORARILY_LOCKED")).toMatch(/15 minutes/);
  expect(twoFactorError("SOMETHING_NEW")).toContain("SOMETHING_NEW");
});
