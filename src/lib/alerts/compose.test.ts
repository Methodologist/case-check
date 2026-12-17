import { describe, expect, it } from "vitest";
import { composeEmail, decide, mimeMessage, recipientsFor, type AlertCheck, type Contact } from "./compose";

const contacts: Contact[] = [
  { email: "lead@example.com", name: "Lead", notifyOn: "review" },
  { email: "qa@example.com", name: null, notifyOn: "fail" },
];

const check = (over: Partial<AlertCheck> = {}): AlertCheck => ({
  id: "c1",
  kind: "layer",
  verdict: "fail",
  capturedAt: "2026-12-15T10:00:00.000Z",
  summary: "One case missing.",
  reasons: ["Slot 4: no case"],
  layer: 2,
  pallet: { id: "p1", label: "OUT-7", flow: "build" },
  ...over,
});

const now = Date.parse("2026-12-15T10:05:00.000Z");

describe("recipientsFor", () => {
  it("tells everyone about failures and only review subscribers about reviews", () => {
    expect(recipientsFor("fail", contacts)).toEqual(["lead@example.com", "qa@example.com"]);
    expect(recipientsFor("review", contacts)).toEqual(["lead@example.com"]);
    expect(recipientsFor("pass", contacts)).toEqual([]);
  });
});

describe("decide", () => {
  it("skips passes and logs 'none' with no one to tell", () => {
    expect(decide(check({ verdict: "pass" }), contacts, [], now)).toEqual({ status: "skip" });
    expect(decide(check(), [], [], now)).toEqual({ status: "none" });
    expect(decide(check({ verdict: "review" }), [contacts[1]], [], now)).toEqual({ status: "none" });
  });

  it("sends, then holds further problems on the same pallet inside the window", () => {
    expect(decide(check(), contacts, [], now).status).toBe("send");
    const sentAt = (min: number) => ({ createdAt: new Date(now - min * 60_000).toISOString(), status: "sent" as const, checkId: "c0" });
    expect(decide(check(), contacts, [sentAt(4)], now).status).toBe("grouped");
    expect(decide(check(), contacts, [sentAt(11)], now).status).toBe("send");
    // A held or failed one doesn't count as an email that went out.
    expect(decide(check(), contacts, [{ ...sentAt(1), status: "grouped" }], now).status).toBe("send");
    // Checks on no pallet are never grouped.
    expect(decide(check({ pallet: null }), contacts, [sentAt(1)], now).status).toBe("send");
  });
});

describe("composeEmail", () => {
  it("names the stage, the pallet and the reasons, and links the check", () => {
    const e = composeEmail(check(), [], "https://example.test");
    expect(e.subject).toBe("Failed: layer after placing, pallet OUT-7, layer 2");
    expect(e.text).toContain("- Slot 4: no case");
    expect(e.text).toContain("https://example.test/checks/c1");
    expect(e.text).toContain("https://example.test/pallets/p1");
  });

  it("lists what was held back since the last email", () => {
    const e = composeEmail(check(), [check({ id: "c0", reasons: ["Slot 2: shifted 40 mm"], layer: 1 })], "https://example.test");
    expect(e.text).toContain("Also on this pallet since the last email (1):");
    expect(e.text).toContain("layer after placing (layer 1): Slot 2: shifted 40 mm");
  });

  it("escapes typed text in the HTML", () => {
    const e = composeEmail(check({ pallet: { id: "p1", label: "<b>x</b>", flow: "breakdown" } }), [], "https://example.test");
    expect(e.html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(e.html).not.toContain("<b>x</b>");
    expect(e.subject).toContain("layer before picking");
  });
});

describe("mimeMessage", () => {
  const email = { subject: "Failed: case\r\nBcc: evil@example.com", text: "hi", html: "<p>hi</p>" };

  it("encodes the subject so line breaks can't add headers", () => {
    const raw = mimeMessage({ from: "alerts@example.com", to: ["a@example.com"], email }, "B");
    const headers = raw.split("\r\n\r\n")[0];
    expect(headers).not.toMatch(/^Bcc:/m);
    const subject = headers.match(/^Subject: =\?UTF-8\?B\?(.+)\?=$/m)![1];
    expect(Buffer.from(subject, "base64").toString()).toBe("Failed: case Bcc: evil@example.com");
  });

  it("attaches the photo as base64 lines of at most 76 characters", () => {
    const raw = mimeMessage({ from: "a@example.com", to: ["b@example.com"], email, attachment: { filename: "check c1.jpg", bytes: new Uint8Array(200).fill(7) } }, "B");
    expect(raw).toContain('Content-Disposition: attachment; filename="check_c1.jpg"');
    expect(raw.trimEnd().endsWith("--B--")).toBe(true);
    expect(raw.split("\r\n").every((l) => l.length <= 998)).toBe(true);
    const body = raw.split('filename="check_c1.jpg"')[1];
    expect(body.split("\r\n").filter((l) => /^[A-Za-z0-9+/=]+$/.test(l)).every((l) => l.length <= 76)).toBe(true);
  });
});
