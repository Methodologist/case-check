/**
 * A check saved from the camera page: what the phone sends (checked here before anything is
 * stored) and what the Saved checks pages read back from the `checks` table.
 */
import { z } from "zod";
import { FINDING_LABELS } from "@/lib/results/judge";
import type { CheckKind, Finding, Verdict } from "@/lib/results/types";

/** Largest photo the server accepts. The phone shrinks photos to about 1600 px first (well under). */
export const MAX_PHOTO_BYTES = 2_500_000;
/** Long side the phone shrinks the saved photo to. */
export const SAVED_PHOTO_SIDE = 1600;

const area = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

const finding = z.object({
  code: z.string().refine((c) => Object.hasOwn(FINDING_LABELS, c), "unknown finding code"),
  verdict: z.enum(["review", "fail"]),
  detail: z.string().min(1).max(500),
  slot: z.number().int().min(1).max(200).optional(),
  area: area.optional(),
});

/** What the phone sends with each saved photo. */
export const savedCheckInput = z
  .object({
    kind: z.enum(["case", "layer", "pallet"]),
    layer: z.number().int().min(1).max(50).nullable(),
    verdict: z.enum(["pass", "review", "fail"]),
    summary: z.string().min(1).max(2000),
    casesFound: z.number().int().min(0).max(500),
    capturedAt: z.iso.datetime({ offset: true }),
    findings: z.array(finding).max(200),
    details: z.record(z.string(), z.unknown()),
    photoWidth: z.number().int().min(1).max(10000),
    photoHeight: z.number().int().min(1).max(10000),
    /** The pallet it belongs to (one of the user's own; the database refuses anyone else's). */
    palletId: z.uuid().nullable().default(null),
  })
  .refine((c) => JSON.stringify(c.details).length <= 64_000, { message: "details too large", path: ["details"] })
  .refine((c) => (c.kind === "layer") === (c.layer !== null), { message: "layer is set only for layer checks", path: ["layer"] });

export type SavedCheckInput = z.infer<typeof savedCheckInput>;

/** A row of the `checks` table. */
export interface CheckRow {
  id: string;
  created_at: string;
  captured_at: string;
  kind: CheckKind;
  layer: number | null;
  verdict: Verdict;
  summary: string;
  cases_found: number;
  findings: Finding[];
  details: Record<string, unknown>;
  photo_key: string | null;
  overlay_key: string | null;
  photo_width: number | null;
  photo_height: number | null;
  pallet_id: string | null;
}

/** Columns the list page needs (not the findings and details). */
export const LIST_COLUMNS = "id, captured_at, kind, layer, verdict, summary, cases_found, overlay_key, photo_key, photo_width, photo_height";

/** The two pictures of a check, under one folder per check. */
export const photoKeys = (folder: string) => ({ photo: `checks/${folder}/photo.jpg`, found: `checks/${folder}/found.jpg` });
