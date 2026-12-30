/**
 * A check saved from the camera page: what the phone sends (checked here before anything is
 * stored) and what the Saved checks pages read back from the `checks` table.
 */
import { z } from "zod";
import { FINDING_LABELS } from "@/lib/results/judge";
import type { CheckKind, Finding, Verdict } from "@/lib/results/types";

/** Largest photo the server accepts. The phone shrinks photos to about 1600 px first (well under). */
export const MAX_PHOTO_BYTES = 2_500_000;
/**
 * A short tag for a stored picture, from its storage key. Every picture drawn again is stored under a new
 * key, so the tag changes with it, and a link carrying it never shows an older picture from a cache.
 */
export function pictureVersion(key: string): string {
  let h = 0x811c9dc5; // FNV-1a, 32 bits: a tag, not a secret
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Where one of a check's pictures is served; with the picture's storage key, the link carries its version. */
export const pictureUrl = (id: string, file: "photo" | "found", key?: string | null): string =>
  `/api/checks/${id}/${file}${key ? `?v=${pictureVersion(key)}` : ""}`;

/** What a photo was of, as far as a retake goes: its pallet, its kind, and its layer or side. */
export interface StepOf {
  pallet_id: string | null;
  kind: string;
  layer: number | null;
  side: string | null;
}

/** Whether `now` retakes the same step as `old`: the same pallet, kind of photo, layer and side. */
export const sameStep = (old: StepOf, now: StepOf): boolean =>
  old.pallet_id !== null && old.pallet_id === now.pallet_id && old.kind === now.kind && old.layer === now.layer && (old.side ?? null) === (now.side ?? null);

/** JPEG files start FF D8 FF, whatever type they are declared as. */
export const isJpeg = (b: Uint8Array): boolean => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
/** Long side the phone shrinks the saved photo to. */
export const SAVED_PHOTO_SIDE = 1600;
/** JPEG quality of the saved photo, which is also the copy the camera page checks. */
export const SAVED_PHOTO_QUALITY = 0.9;

const area = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

export const finding = z.object({
  code: z.string().refine((c) => Object.hasOwn(FINDING_LABELS, c), "unknown finding code"),
  verdict: z.enum(["review", "fail"]),
  detail: z.string().min(1).max(500),
  slot: z.number().int().min(1).max(200).optional(),
  area: area.optional(),
  spot: area.optional(),
  share: z.number().min(0).max(10).optional(),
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

/** How far ahead of the server's clock a phone's may run: a photo stamped this soon after its pallet was finished still counts. */
export const FINISH_SLACK_MS = 30_000;

/**
 * Whether a photo was taken after its pallet was finished, so it must not be added: a finished pallet's
 * photos are a closed record, and a later session of the same pallet is compared with it. A photo taken
 * before (still saving when the pallet was finished) belongs to it and is kept.
 */
export function takenAfterFinish(capturedAt: string, closedAt: string | null): boolean {
  if (!closedAt) return false;
  return Date.parse(capturedAt) > Date.parse(closedAt) + FINISH_SLACK_MS;
}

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
  /** The owner's answers on whether the result was right (lib/checks/confirm.ts); null until they give one. */
  confirmed: unknown;
}

/** Columns the list page needs (not the findings and details). */
export const LIST_COLUMNS = "id, captured_at, kind, layer, verdict, summary, cases_found, overlay_key, photo_key, photo_width, photo_height";

/**
 * Preview and production share one photo bucket, and rows copied from one to the other point at the
 * same files. So each environment saves under its own folder ("preview/", "production/") and deletes
 * only from it: a re-check or delete in one can never remove a picture the other still shows. Files
 * from before the folders (no prefix) are kept by both. Local runs have no environment: no folder.
 */
export function photoSpace(environment: string | undefined): string {
  return environment && /^[A-Za-z0-9-]{1,40}$/.test(environment) ? `${environment}/` : "";
}

/** Of the given keys, the ones this environment may delete: only its own when it has a folder. */
export const deletableKeys = (keys: string[], space: string): string[] => (space ? keys.filter((k) => k.startsWith(space)) : keys);

/** The two pictures of a check, under one folder per check, inside the environment's folder. */
export const photoKeys = (folder: string, space = "") => ({ photo: `${space}checks/${folder}/photo.jpg`, found: `${space}checks/${folder}/found.jpg` });
