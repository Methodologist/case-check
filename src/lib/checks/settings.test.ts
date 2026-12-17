import { describe, expect, it } from "vitest";
import { contactInput, contactUpdate, newKeyInput, toAccessKey, toAlertContact } from "./settings";

describe("settings input", () => {
  it("trims key names and refuses empty ones", () => {
    expect(newKeyInput.parse({ name: "  Claude Code  " }).name).toBe("Claude Code");
    expect(newKeyInput.safeParse({ name: "   " }).success).toBe(false);
    expect(newKeyInput.safeParse({ name: "x".repeat(61) }).success).toBe(false);
  });

  it("lower-cases contact emails and fills defaults", () => {
    expect(contactInput.parse({ email: "Lead@Example.com" })).toEqual({ email: "lead@example.com", name: null, notifyOn: "fail", reports: true });
    expect(contactInput.safeParse({ email: "not an email" }).success).toBe(false);
    expect(contactInput.safeParse({ email: "a@b.co", notifyOn: "everything" }).success).toBe(false);
  });

  it("needs something to change", () => {
    expect(contactUpdate.safeParse({}).success).toBe(false);
    expect(contactUpdate.parse({ reports: false })).toEqual({ reports: false });
  });

  it("maps rows", () => {
    expect(
      toAccessKey({ id: "k", name: "n", prefix: "cck_abcdef", created_at: "2026-12-15 10:00:00+00", last_used_at: null, revoked_at: null }),
    ).toEqual({ id: "k", name: "n", prefix: "cck_abcdef", createdAt: "2026-12-15T10:00:00.000Z", lastUsedAt: null, revokedAt: null });
    expect(toAlertContact({ id: "c", email: "a@b.co", name: null, notify_on: "review", reports: false }).notifyOn).toBe("review");
  });
});
