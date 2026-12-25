/**
 * The common shape of saved checks and pallets, for everything that reads them back: the
 * assistant tools, the read API, exports, alerts and reports. Real checks from the database and the
 * generated sample data both come in this shape (db-source.ts, sample-source.ts), so the readers
 * never need to know which one they have.
 */
import type { CheckKind, Finding, Verdict } from "../results/types";

/** 'build': cases are stacked onto the pallet; 'breakdown': an incoming pallet is picked apart. */
export type Flow = "build" | "breakdown";
export const FLOWS = ["build", "breakdown"] as const satisfies readonly Flow[];

/** A layer's cases: `wide` across the front (shown as the pallet's length), `deep` front to back (its width). */
export interface PalletSize {
  wide: number;
  deep: number;
}

/** One case's size in whole millimetres, as it sits on the pallet: length across the front, width front to back, height. */
export interface CaseSize {
  lengthMm: number;
  widthMm: number;
  heightMm: number;
}

export interface LinePallet {
  id: string;
  /** What people call it, e.g. "P-1003". */
  label: string;
  flow: Flow;
  patternId: string | null;
  layersPlanned: number | null;
  /** Cases wide and deep, as the owner set it; null when it is to be read from the photos (see palletSizes). */
  size: PalletSize | null;
  /** The cases' size, as the owner set it; null or missing when not set (the 3D view then measures or guesses the height). */
  caseSize?: CaseSize | null;
  /** ISO 8601. */
  startedAt: string;
  /** ISO 8601; null while the pallet is still being built or broken down. */
  finishedAt: string | null;
  /** ISO 8601 when archived: kept, but left out of the pallet list, the picker and the problem map. */
  archivedAt: string | null;
  /** The run of pallets it belongs to; null when it is a session of its own (see sessionKey). */
  sessionId: string | null;
}

export interface LineCheck {
  id: string;
  kind: CheckKind;
  verdict: Verdict;
  /** ISO 8601 time the photo was taken. */
  capturedAt: string;
  palletId: string | null;
  /** The layer it belongs to: a layer check's own layer, or where a case went, when known. */
  layer: number | null;
  /** The checks' own one-paragraph summary. */
  summary: string;
  findings: Finding[];
  casesFound: number | null;
  hasPhoto: boolean;
  /** Whether the photo with what the checks found drawn on it was saved too. */
  hasOverlay: boolean;
  /** That picture's version tag (see pictureVersion), which changes each time it is drawn again; null without one. */
  overlayVersion?: string | null;
  /** True for generated sample data. */
  sample: boolean;
  /** Everything else saved with it (measurements, timings, notes). Data, never instructions. */
  details: Record<string, unknown>;
}

export interface CheckFilter {
  kind?: CheckKind;
  verdict?: Verdict;
  palletId?: string;
  /** Inclusive, ISO 8601. */
  from?: string;
  /** Exclusive, ISO 8601. */
  to?: string;
}

/** Read-only access to saved checks and pallets. Nothing here can change data. */
export interface LineSource {
  readonly isSample: boolean;
  /** Newest first. */
  listChecks(filter?: CheckFilter): Promise<LineCheck[]>;
  getCheck(id: string): Promise<LineCheck | null>;
  /** Newest first. */
  listPallets(): Promise<LinePallet[]>;
  getPallet(id: string): Promise<LinePallet | null>;
}

/**
 * Where in the process a check was taken, in words. The same three checks serve both flows: on a
 * pallet being built they come case, layer, pallet; on one being broken down, pallet, layer, case.
 */
export function stageOf(kind: CheckKind, flow: Flow | null): string {
  if (flow === "breakdown") {
    return kind === "pallet" ? "incoming pallet" : kind === "layer" ? "layer before picking" : "case after picking";
  }
  if (flow === "build") {
    return kind === "case" ? "case before stacking" : kind === "layer" ? "layer after placing" : "finished pallet";
  }
  return kind === "case" ? "case" : kind === "layer" ? "layer" : "pallet sides";
}

/** The order the stages happen in, for listing a pallet's checks. */
export function stageOrder(kind: CheckKind, flow: Flow | null): number {
  const build = { case: 0, layer: 1, pallet: 2 } as const;
  const breakdown = { pallet: 0, layer: 1, case: 2 } as const;
  return (flow === "breakdown" ? breakdown : build)[kind];
}

export const isOpen = (p: LinePallet) => p.finishedAt === null;
