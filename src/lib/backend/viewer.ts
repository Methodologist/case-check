/**
 * Who a records page reads for: the signed-in owner, or, under /demo, the read-only demo. Server code only.
 *
 * The demo reads one owner's records, named by DEMO_OWNER_ID in the environment; without it there is no demo.
 * It reads as the server's admin role, the same way an access key does (keys.ts), because a demo visitor isn't
 * signed in. That role skips row-level security, so two things keep the demo to what it may show: every query
 * filters on the demo owner (dbSource with an owner id), and demoView narrows that to pallets that aren't
 * archived and their checks. The demo only ever reads: nothing here writes.
 */
import type { CheckRow } from "@/lib/checks/saved";
import { linkFor } from "@/lib/demo-paths";
import { dbSource, isUuid } from "@/lib/records/db-source";
import { demoView } from "@/lib/records/demo-source";
import type { LineSource } from "@/lib/records/types";
import { adminClient } from "./keys";
import { getSignedIn } from "./server";

export interface Viewer {
  demo: boolean;
  source: LineSource;
  /** The page's own links, as this viewer reaches them (under /demo in the demo). */
  link: (href: string) => string;
  /** One check's whole row, for its page; null if it isn't this viewer's to see. */
  checkRow(id: string): Promise<CheckRow | null>;
  /** A pallet's name, for a check's back link. */
  palletLabel(id: string): Promise<{ id: string; label: string } | null>;
  /** The newest other check still waiting for the owner's answer, for "next"; always null in the demo. */
  nextToConfirm(notId: string): Promise<string | null>;
}

/** Columns a check's page reads. */
const CHECK_PAGE_COLUMNS =
  "id, created_at, captured_at, kind, layer, verdict, summary, cases_found, findings, details, photo_key, overlay_key, photo_width, photo_height, pallet_id, confirmed";

/** The signed-in owner, or null. */
export async function ownerViewer(): Promise<Viewer | null> {
  const user = await getSignedIn();
  if (!user) return null;
  const source = dbSource(user.db);
  return {
    demo: false,
    source,
    link: linkFor(false),
    async checkRow(id) {
      if (!isUuid(id)) return null;
      const { data } = await user.db.from("checks").select(CHECK_PAGE_COLUMNS).eq("id", id).maybeSingle();
      return (data as CheckRow | null) ?? null;
    },
    async palletLabel(id) {
      const p = await source.getPallet(id);
      return p && { id: p.id, label: p.label };
    },
    async nextToConfirm(notId) {
      const { data } = await user.db.from("checks").select("id").is("confirmed", null).neq("id", notId).order("captured_at", { ascending: false }).limit(1);
      return ((data ?? []) as { id: string }[])[0]?.id ?? null;
    },
  };
}

/** A sign-in user id as the backend makes them (letters, digits, - and _), not a pattern a filter could misread. */
const USER_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The demo owner's id, if a demo is set up here. */
export function demoOwnerId(): string | null {
  const id = process.env.DEMO_OWNER_ID?.trim();
  return id && USER_ID.test(id) ? id : null;
}

/** The read-only demo, or null when this deployment has none. */
export function demoViewer(): Viewer | null {
  const ownerId = demoOwnerId();
  const db = adminClient();
  if (!ownerId || !db) return null;
  const source = demoView(dbSource(db, ownerId));
  return {
    demo: true,
    source,
    link: linkFor(true),
    async checkRow(id) {
      if (!isUuid(id)) return null;
      const { data } = await db.from("checks").select(CHECK_PAGE_COLUMNS).eq("owner_id", ownerId).eq("id", id).maybeSingle();
      const row = data as CheckRow | null;
      if (!row || !(await source.shows({ palletId: row.pallet_id }))) return null;
      // The owner's own answers stay private.
      return { ...row, confirmed: null };
    },
    async palletLabel(id) {
      const p = await source.getPallet(id);
      return p && { id: p.id, label: p.label };
    },
    nextToConfirm: async () => null,
  };
}
