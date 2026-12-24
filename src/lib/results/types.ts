/**
 * The shape of every saved check result. The same types are used by the sample data, by the
 * dashboard and, later, by the database and the phone app, so a result looks the same wherever
 * it comes from.
 */

export type CheckKind = "case" | "layer" | "pallet";

/** "review" means a person should look: close to a limit, or the camera wasn't sure. */
export type Verdict = "pass" | "fail" | "review";

export type FindingCode =
  // Each case, before stacking
  | "tape_off_center"
  | "tape_crooked"
  | "top_bulging"
  | "size_mismatch"
  | "label_missing"
  | "barcode_unreadable"
  | "label_wrong_side"
  | "damage"
  // Each layer, from above
  | "case_missing"
  | "case_shifted"
  | "case_rotated"
  | "overhang"
  // The finished pallet
  | "label_not_facing_out"
  | "pallet_lean";

export interface Finding {
  code: FindingCode;
  verdict: Exclude<Verdict, "pass">;
  /** Plain-language reason with the measured value, e.g. "Tape 7 mm off the seam (limit 5 mm)". */
  detail: string;
  /** For layer findings: which slot in the pattern (1-based). */
  slot?: number;
  /**
   * Where in the photo the problem is, so pages can highlight it. Set by the camera step for real
   * captures; sample results have no photo and leave it out.
   */
  area?: Area;
  /** For damage: the part of the case the model looked hardest at, a rough patch rather than a tear's outline. */
  spot?: Area;
  /** For a gap between two cases: how wide it is, as a share of a case's width. */
  share?: number;
}

/** A box in a photo, as fractions (0 to 1) of the photo's width and height. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Photo {
  src: string;
  width: number;
  height: number;
}

/** Which face of a case, seen from the case's own front. */
export type Side = "front" | "back" | "left" | "right" | "top";

export interface Sku {
  id: string;
  name: string;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  /** The face the label should be on. */
  labelSide: Side;
}

interface CheckBase {
  id: string;
  verdict: Verdict;
  /** ISO 8601 time the photo was taken. */
  capturedAt: string;
  /** null for sample results, which have no real photo. */
  photo: Photo | null;
  findings: Finding[];
  palletId: string | null;
  /** True for generated sample data, so it is never mistaken for a real capture. */
  sample: boolean;
}

export interface CaseMeasurements {
  lengthMm: number;
  widthMm: number;
  /** Distance from the tape's centre line to the flap seam. */
  tapeOffsetMm: number;
  /** Angle between the tape and the seam. */
  tapeAngleDeg: number;
  /** How far the middle of the top rises above its edges. */
  bulgeMm: number;
  labelSide: Side | null;
  barcode: string | null;
  /** Damage model output, 0 (looks intact) to 1 (looks damaged). */
  damageScore: number;
}

export interface SlotRef {
  layer: number;
  slot: number;
}

export interface CaseCheck extends CheckBase {
  kind: "case";
  skuId: string;
  /** Where the case went on the pallet; null if it was rejected before stacking. */
  placedAt: SlotRef | null;
  measurements: CaseMeasurements;
}

export interface SlotMeasurement {
  slot: number;
  present: boolean;
  /** Offset of the case centre from its planned position, in pallet millimetres. */
  dxMm: number;
  dyMm: number;
  /** Rotation from the planned orientation. */
  rotationDeg: number;
  /** The case check of the case placed here, if known. */
  caseId: string | null;
}

export interface LayerCheck extends CheckBase {
  kind: "layer";
  layer: number;
  patternId: string;
  slots: SlotMeasurement[];
}

export interface PalletCheck extends CheckBase {
  kind: "pallet";
  leanDeg: number;
  outerCases: number;
  labelsFacingOut: number;
}

export type CheckResult = CaseCheck | LayerCheck | PalletCheck;

export interface Pallet {
  id: string;
  skuId: string;
  layersPlanned: number;
  startedAt: string;
  finishedAt: string | null;
}
