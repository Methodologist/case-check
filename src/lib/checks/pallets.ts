/**
 * Pallets that saved checks belong to: what the camera page sends to make one, and its default
 * label. A pallet is either built (cases stacked onto it) or broken down (an incoming pallet picked
 * apart); the same three checks serve both, in the opposite order.
 */
import { z } from "zod";
import { type CaseSize, FLOWS, type Flow, type LinePallet, type PalletSize } from "@/lib/records/types";

/** The most cases a layer can be across, either way. */
export const MAX_ACROSS = 12;
export const MAX_LAYERS = 50;
const across = z.number().int().min(1).max(MAX_ACROSS);
const high = z.number().int().min(1).max(MAX_LAYERS);
export const sizeInput = z.object({ wide: across, deep: across });
/** A whole pallet's size, as set on a saved pallet: its layers' size and how many there are. */
export const fullSizeInput = sizeInput.extend({ layers: high });

/** Length × width × height, in cases: "3 × 2 × 4" is 3 across the front, 2 front to back, 4 layers. */
export const sizeLabel = (s: PalletSize, layers: number | null): string => `${s.wide} × ${s.deep}${layers ? ` × ${layers}` : ""}`;

/** A case's sides in whole millimetres: from a small carton to the longest a pallet takes. */
export const CASE_MM = { min: 20, max: 3000 } as const;
const mm = z.number().int().min(CASE_MM.min).max(CASE_MM.max);
export const caseSizeInput = z.object({ lengthMm: mm, widthMm: mm, heightMm: mm });

/**
 * A case size as typed: decimals are fine (a size converted from inches, say) and are saved to the nearest whole
 * millimetre. `size` is null until all three are typed and in range; `rounded` says a typed decimal was rounded.
 */
export function typedCaseSize(length: string, width: string, height: string): { size: CaseSize | null; rounded: boolean } {
  const whole = (v: string) => (v.trim() === "" ? NaN : Math.round(Number(v)));
  const size = caseSizeInput.safeParse({ lengthMm: whole(length), widthMm: whole(width), heightMm: whole(height) }).data ?? null;
  const rounded = [length, width, height].some((v) => v.trim() !== "" && Number.isFinite(Number(v)) && !Number.isInteger(Number(v)));
  return { size, rounded };
}

/** "286 × 152 × 222 mm": length across the front × width front to back × height. */
export const caseSizeLabel = (c: CaseSize): string => `${c.lengthMm} × ${c.widthMm} × ${c.heightMm} mm`;

export const newPalletInput = z.object({
  label: z.string().trim().min(1).max(60),
  flow: z.enum(FLOWS),
  layersPlanned: high.nullable().default(null),
  /** Null: read it from the photos. */
  size: sizeInput.nullable().default(null),
  /** The cases' size; null keeps the one already set on a saved pallet of the same name, if any. */
  caseSize: caseSizeInput.nullable().default(null),
  patternId: z.string().max(60).nullable().default(null),
  notes: z.string().max(500).nullable().default(null),
  /** A pallet whose session this one carries on; null starts a new session. */
  continues: z.uuid().nullable().default(null),
});

export type NewPallet = z.infer<typeof newPalletInput>;

/** Finish or reopen a pallet, archive or restore it, set its size or its cases' size (null clears it): at least one of them. */
export const palletUpdate = z
  .object({ closed: z.boolean().optional(), archived: z.boolean().optional(), size: fullSizeInput.optional(), caseSize: caseSizeInput.nullable().optional() })
  .refine((u) => u.closed !== undefined || u.archived !== undefined || u.size !== undefined || u.caseSize !== undefined, { message: "nothing to change" });

/** A label to start from: OUT for pallets being built, IN for incoming ones, then the local time. */
export function defaultLabel(flow: Flow, at = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${flow === "build" ? "OUT" : "IN"}-${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`;
}

/** A trailing timestamp this app added ("-1220-1931", optionally with seconds), so it isn't repeated. */
const STAMP = /[-\s]\d{4}-\d{4}(\d{2})?$/;

/** A pallet's reusable name: its label without the session's timestamp ("Line A-1220-1931" -> "Line A"). */
export function palletBase(label: string): string {
  return label.replace(STAMP, "").trim() || label.trim();
}

/** Which saved pallet a pallet belongs to: same name, same flow. */
export const savedKey = (p: Pick<LinePallet, "flow" | "label">): string => `${p.flow}:${palletBase(p.label).toLowerCase()}`;

/** The timestamp part of a session's label, or "" if it has none. */
export function sessionStamp(label: string): string {
  return label.match(STAMP)?.[0].slice(1) ?? "";
}

/**
 * A saved pallet: a name and its type (building or breaking down), used for pallet after pallet, in
 * sessions. The newest one's layers and pattern carry forward.
 */
export interface SavedPallet<P extends LinePallet = LinePallet> {
  key: string;
  name: string;
  flow: Flow;
  layersPlanned: number | null;
  patternId: string | null;
  /** The size set on it (on its newest pallet that has one), or null. */
  size: PalletSize | null;
  /** Its cases' size (on its newest pallet that has one), or null. */
  caseSize: CaseSize | null;
  /** Every pallet of that name, newest first; sessionsOf groups them. */
  pallets: P[];
  /** The one still in progress, if any (the newest). */
  open: P | null;
  lastUsed: string;
}

/** Pallets grouped into saved pallets by name and type, most recently used first. Archived ones are left out. */
export function savedPallets<P extends LinePallet>(pallets: readonly P[]): SavedPallet<P>[] {
  const groups = new Map<string, SavedPallet<P>>();
  for (const p of pallets.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    if (p.archivedAt) continue;
    const name = palletBase(p.label);
    const key = savedKey(p);
    const g = groups.get(key);
    if (g) {
      g.pallets.push(p);
      if (!g.open && !p.finishedAt) g.open = p;
      g.size ??= p.size;
      g.caseSize ??= p.caseSize ?? null;
    } else {
      groups.set(key, {
        key,
        name,
        flow: p.flow,
        layersPlanned: p.layersPlanned,
        patternId: p.patternId,
        size: p.size,
        caseSize: p.caseSize ?? null,
        pallets: [p],
        open: p.finishedAt ? null : p,
        lastUsed: p.startedAt,
      });
    }
  }
  return [...groups.values()];
}

/** The session a pallet belongs to; one that wasn't started as part of a run is a session of its own. */
export const sessionKey = (p: Pick<LinePallet, "id" | "sessionId">): string => p.sessionId ?? p.id;

/** A run of pallets, one after another. */
export interface PalletSession<P extends LinePallet = LinePallet> {
  id: string;
  /** In the order they were started: the first is Pallet 1. */
  pallets: P[];
  startedAt: string;
}

/** Pallets grouped into their sessions, newest session first. */
export function sessionsOf<P extends LinePallet>(pallets: readonly P[]): PalletSession<P>[] {
  const byTime = pallets.toSorted((a, b) => a.startedAt.localeCompare(b.startedAt));
  return [...Map.groupBy(byTime, sessionKey)]
    .map(([id, ps]) => ({ id, pallets: ps, startedAt: ps[0].startedAt }))
    .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * The next pallet's label: the same name with a new timestamp, e.g. "Line A-1220-1931" after
 * "Line A-1220-1902". Seconds are added if the minute would repeat the label it follows.
 */
export function nextLabel(label: string, flow: Flow, at = new Date()): string {
  const base = palletBase(label);
  if (!base) return defaultLabel(flow, at);
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`;
  const room = 60 - stamp.length - 3;
  const name = `${base.slice(0, room)}-${stamp}`;
  return name === label ? `${name}${p(at.getSeconds())}` : name;
}

export const FLOW_LABEL: Record<Flow, string> = { build: "Building", breakdown: "Breaking down" };

/** What has to be typed before a pallet is deleted for good. */
export const DELETE_WORD = "delete";

/** Whether the typed text confirms a delete: the whole word, however the phone capitalised or spaced it. */
export const deleteConfirmed = (typed: string): boolean => typed.trim().toLowerCase() === DELETE_WORD;
