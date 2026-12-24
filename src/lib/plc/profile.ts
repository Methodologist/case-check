/**
 * A line's PLC profile: which controller the camera would hand its results to, and the tag map for
 * the handshake between them. Every tag lives in the PLC; the camera reads some and writes others,
 * as a vision PC does on an Allen-Bradley controller over EtherNet/IP. In this prototype the PLC is
 * simulated (handshake.ts); a bridge program could read the same profile and talk to a real one.
 */
import { z } from "zod";

export const PROTOCOLS = ["ethernet-ip"] as const;
export type Protocol = (typeof PROTOCOLS)[number];
export const PROTOCOL_NAMES: Record<Protocol, string> = { "ethernet-ip": "Allen-Bradley EtherNet/IP" };

/** The handshake's tags, in the order they are used. */
export const TAG_ROLES = ["trigger", "busy", "done", "result", "ack", "heartbeat"] as const;
export type TagRole = (typeof TAG_ROLES)[number];

/** What each tag is, for the tag table: its Logix data type, who writes it, and what it means. */
export const TAG_INFO: Record<TagRole, { type: "BOOL" | "DINT"; writer: "PLC" | "Camera"; meaning: string }> = {
  trigger: { type: "BOOL", writer: "PLC", meaning: "Something is in position: take and check the photo" },
  busy: { type: "BOOL", writer: "Camera", meaning: "Checking" },
  done: { type: "BOOL", writer: "Camera", meaning: "The result is written and can be read" },
  result: { type: "DINT", writer: "Camera", meaning: "The verdict as a number (0 while there is none)" },
  ack: { type: "BOOL", writer: "PLC", meaning: "The PLC has read the result" },
  heartbeat: { type: "DINT", writer: "Camera", meaning: "Counts up every second while the camera is alive" },
};

export const SIGNALS = ["PASS", "HOLD", "REJECT"] as const;
export type ResultSignal = (typeof SIGNALS)[number];

/**
 * Logix tag names: a letter or underscore first, then letters, digits and underscores, at most 40
 * characters, no two underscores in a row and none at the end. A member of a user-defined type is
 * written with a dot (CaseCheck.Result), each part following the same rule.
 */
export function tagNameProblem(name: string): string | null {
  if (!name) return "is empty";
  const parts = name.split(".");
  if (parts.length > 4) return "has too many dots";
  for (const part of parts) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(part)) return "may only use letters, digits and underscores, and can't start with a digit";
    if (part.length > 40) return "has a part longer than 40 characters";
    if (part.includes("__")) return "can't have two underscores in a row";
    if (part.endsWith("_")) return "can't end with an underscore";
  }
  return null;
}

const tagName = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const problem = tagNameProblem(v);
    if (problem) ctx.addIssue({ code: "custom", message: `Tag name "${v}" ${problem}.` });
  });

const ipv4 = z
  .string()
  .trim()
  .refine((v) => /^(\d{1,3})(\.\d{1,3}){3}$/.test(v) && v.split(".").every((n) => Number(n) <= 255), "Give an IPv4 address, such as 192.168.1.10.");

/** A result code: a positive DINT. 0 is kept for "no result yet". */
const code = z.number().int().min(1).max(2_147_483_647);

export const plcProfile = z
  .object({
    protocol: z.enum(PROTOCOLS),
    /** Always true for now: nothing in this app talks to real equipment. */
    simulated: z.literal(true),
    controller: z.string().trim().min(1).max(60),
    address: ipv4,
    /** The controller's slot in its chassis (the path 1,<slot>), 0 for a CompactLogix. */
    slot: z.number().int().min(0).max(16),
    tags: z.object({ trigger: tagName, busy: tagName, done: tagName, result: tagName, ack: tagName, heartbeat: tagName }),
    codes: z.object({ PASS: code, HOLD: code, REJECT: code }),
  })
  .superRefine((p, ctx) => {
    const names = TAG_ROLES.map((r) => p.tags[r].toLowerCase());
    TAG_ROLES.forEach((r, i) => {
      if (names.indexOf(names[i]) !== i) ctx.addIssue({ code: "custom", path: ["tags", r], message: `Tag "${p.tags[r]}" is used twice: each role needs its own tag.` });
    });
    const codes = SIGNALS.map((s) => p.codes[s]);
    SIGNALS.forEach((s, i) => {
      if (codes.indexOf(codes[i]) !== i) ctx.addIssue({ code: "custom", path: ["codes", s], message: `Result code ${p.codes[s]} is used twice: PASS, HOLD and REJECT each need their own.` });
    });
  });

export type PlcProfile = z.infer<typeof plcProfile>;

/** A sensible start: a CompactLogix on the usual private network, tags prefixed CaseCheck_. */
export const DEFAULT_PROFILE: PlcProfile = {
  protocol: "ethernet-ip",
  simulated: true,
  controller: "CompactLogix 5380",
  address: "192.168.1.10",
  slot: 0,
  tags: {
    trigger: "CaseCheck_Trigger",
    busy: "CaseCheck_Busy",
    done: "CaseCheck_Done",
    result: "CaseCheck_Result",
    ack: "CaseCheck_Ack",
    heartbeat: "CaseCheck_Heartbeat",
  },
  codes: { PASS: 1, HOLD: 2, REJECT: 3 },
};

/** The first problem with a profile, in words, or null when it is fine. */
export function profileProblem(input: unknown): string | null {
  const parsed = plcProfile.safeParse(input);
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? "The profile isn't valid.");
}

/** A line's name as people type it: trimmed, with runs of spaces made one. */
export const lineName = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(1, "Name the line.").max(60, "Keep the line's name to 60 characters."));

/** Whether two line names are the same line ("line a" is "Line A"). */
export const sameLine = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

export interface LineProfile {
  id: string;
  line: string;
  plc: PlcProfile;
  updatedAt: string;
}

export const LINE_PROFILE_COLUMNS = "id, line, plc, updated_at";

/** A row as read back. A stored profile that no longer fits the rules is left out rather than half-used. */
export function toLineProfile(r: { id: string; line: string; plc: unknown; updated_at: string }): LineProfile | null {
  const parsed = plcProfile.safeParse(r.plc);
  return parsed.success ? { id: r.id, line: r.line, plc: parsed.data, updatedAt: new Date(r.updated_at).toISOString() } : null;
}

export const lineProfileInput = z.object({ line: lineName, plc: plcProfile });
