/**
 * What the settings page sends: a name for a new access key, and the people who get alert emails
 * and shift reports. The database checks the same limits; these give a clear message first.
 */
import { z } from "zod";

/** `code`: from the authenticator app, needed when the user has two-factor on. */
export const newKeyInput = z.object({ name: z.string().trim().min(1).max(60), code: z.string().max(20).optional() });

export const NOTIFY_ON = ["fail", "review"] as const;
export type NotifyOn = (typeof NOTIFY_ON)[number];

export const contactInput = z.object({
  email: z.email().max(254).transform((e) => e.trim().toLowerCase()),
  name: z.string().trim().max(80).nullable().default(null),
  notifyOn: z.enum(NOTIFY_ON).default("fail"),
  reports: z.boolean().default(true),
});

export const contactUpdate = z
  .object({ name: z.string().trim().max(80).nullable(), notifyOn: z.enum(NOTIFY_ON), reports: z.boolean() })
  .partial()
  .refine((u) => Object.keys(u).length > 0, "Nothing to change.");

export interface AccessKey {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface AlertContact {
  id: string;
  email: string;
  name: string | null;
  notifyOn: NotifyOn;
  reports: boolean;
}

export const KEY_COLUMNS = "id, name, prefix, created_at, last_used_at, revoked_at";
export const CONTACT_COLUMNS = "id, email, name, notify_on, reports";

const iso = (t: string | null) => (t ? new Date(t).toISOString() : null);

export function toAccessKey(r: { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }): AccessKey {
  return { id: r.id, name: r.name, prefix: r.prefix, createdAt: iso(r.created_at)!, lastUsedAt: iso(r.last_used_at), revokedAt: iso(r.revoked_at) };
}

export function toAlertContact(r: { id: string; email: string; name: string | null; notify_on: string; reports: boolean }): AlertContact {
  return { id: r.id, email: r.email, name: r.name, notifyOn: r.notify_on === "review" ? "review" : "fail", reports: r.reports };
}
