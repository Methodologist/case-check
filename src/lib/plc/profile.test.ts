import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE, lineName, lineProfileInput, profileProblem, sameLine, tagNameProblem, toLineProfile } from "./profile";

const withTags = (tags: Partial<typeof DEFAULT_PROFILE.tags>) => ({ ...DEFAULT_PROFILE, tags: { ...DEFAULT_PROFILE.tags, ...tags } });

describe("tag names follow the Logix rules", () => {
  it("accepts ordinary tags and members of a user-defined type", () => {
    for (const ok of ["CaseCheck_Trigger", "_Local", "Line1.CaseCheck.Result", "A", "x".repeat(40)]) expect(tagNameProblem(ok), ok).toBeNull();
  });

  it("refuses what Studio 5000 refuses", () => {
    expect(tagNameProblem("")).toMatch(/empty/);
    expect(tagNameProblem("1stTag")).toMatch(/digit/);
    expect(tagNameProblem("Case Check")).toMatch(/letters, digits/);
    expect(tagNameProblem("Case-Check")).toMatch(/letters, digits/);
    expect(tagNameProblem("Case__Check")).toMatch(/two underscores/);
    expect(tagNameProblem("CaseCheck_")).toMatch(/end with an underscore/);
    expect(tagNameProblem("x".repeat(41))).toMatch(/40 characters/);
    expect(tagNameProblem("a.b.c.d.e")).toMatch(/dots/);
    expect(tagNameProblem("Line1..Result")).not.toBeNull();
  });
});

describe("a PLC profile", () => {
  it("starts valid", () => {
    expect(profileProblem(DEFAULT_PROFILE)).toBeNull();
  });

  it("needs a tag of its own for every role", () => {
    expect(profileProblem(withTags({ ack: "CaseCheck_Done" }))).toMatch(/used twice/);
    // Logix names ignore case, so these clash too.
    expect(profileProblem(withTags({ ack: "casecheck_done" }))).toMatch(/used twice/);
  });

  it("needs a different code for each verdict, and none of them 0", () => {
    expect(profileProblem({ ...DEFAULT_PROFILE, codes: { PASS: 1, HOLD: 1, REJECT: 3 } })).toMatch(/used twice/);
    expect(profileProblem({ ...DEFAULT_PROFILE, codes: { PASS: 0, HOLD: 2, REJECT: 3 } })).not.toBeNull();
    expect(profileProblem({ ...DEFAULT_PROFILE, codes: { PASS: 1.5, HOLD: 2, REJECT: 3 } })).not.toBeNull();
  });

  it("needs an IPv4 address and a slot in range", () => {
    expect(profileProblem({ ...DEFAULT_PROFILE, address: "192.168.1.300" })).toMatch(/IPv4/);
    expect(profileProblem({ ...DEFAULT_PROFILE, address: "plc.local" })).toMatch(/IPv4/);
    expect(profileProblem({ ...DEFAULT_PROFILE, slot: 17 })).not.toBeNull();
  });

  it("only comes simulated, over EtherNet/IP", () => {
    expect(profileProblem({ ...DEFAULT_PROFILE, simulated: false })).not.toBeNull();
    expect(profileProblem({ ...DEFAULT_PROFILE, protocol: "modbus" })).not.toBeNull();
  });

  it("trims what was typed", () => {
    const parsed = lineProfileInput.parse({ line: "  Line   A ", plc: withTags({ trigger: "  Go " }) });
    expect(parsed.line).toBe("Line A");
    expect(parsed.plc.tags.trigger).toBe("Go");
  });
});

describe("line names", () => {
  it("match whatever their case and spacing", () => {
    expect(sameLine("Line A", " line  a")).toBe(true);
    expect(sameLine("Line A", "Line B")).toBe(false);
  });

  it("must be named, and not too long", () => {
    expect(lineName.safeParse("   ").success).toBe(false);
    expect(lineName.safeParse("x".repeat(61)).success).toBe(false);
  });
});

describe("a stored profile", () => {
  it("is read back, or left out when it no longer fits the rules", () => {
    const row = { id: "1", line: "Line A", plc: DEFAULT_PROFILE, updated_at: "2026-12-22T10:00:00Z" };
    expect(toLineProfile(row)?.plc.tags.result).toBe("CaseCheck_Result");
    expect(toLineProfile({ ...row, plc: { protocol: "ethernet-ip" } })).toBeNull();
  });
});
