/**
 * Accuracy for the Reports page, two ways:
 * - on the owner's own line: their answers on each check's page ("Was this right?"), over every check so
 *   far, not only the report's window (answers are few, and accuracy belongs to the checks, not a shift);
 * - on test photos: what the models scored when they were trained, on photos they never learned from.
 *
 * The test figures are copied from the model files' own records (data/models/*.json, written by the
 * training scripts; not in git). accuracy.test.ts compares them whenever those files are on the machine.
 */
import type { Reader } from "@/lib/backend/reader";
import { tallyAccuracy, type Accuracy, type ConfirmRow } from "@/lib/checks/confirm";
import { MAX_ROWS } from "@/lib/records/db-source";

export async function loadAccuracy(reader: Reader): Promise<Accuracy | null> {
  let q = reader.db.from("checks").select("verdict, checks:details->checks, confirmed");
  if (reader.ownerId) q = q.eq("owner_id", reader.ownerId);
  const { data, error } = await q.order("captured_at", { ascending: false }).limit(MAX_ROWS);
  if (error) return null;
  const rows = (data ?? []) as ConfirmRow[];
  return tallyAccuracy(rows, rows.length);
}

/** One measured figure: `hit` of `of`. */
export interface Measure {
  hit: number;
  of: number;
}

export interface ModelTests {
  damage: {
    model: string;
    /** Public photos held back from training. */
    publicDamagedCaught: Measure;
    publicIntactFlagged: Measure;
    /** Our own photos of intact cases, held back. */
    ownIntactFlagged: Measure;
    /** Our own photos of cases with real holes; never trained on. */
    realHolesCaught: Measure;
    /** The other, undamaged cases in those same photos. */
    realOthersFlagged: Measure;
  };
  outline: {
    model: string;
    /** Share of the real cases in the test photos it found. */
    recall: number;
    /** Share of the outlines it drew that were real cases. */
    precision: number;
    mAP50: number;
  };
}

/**
 * damage-mobilenet-v3-large-v4 "after", scored the way the app judges: flag if the whole case or any
 * quarter of it is over the review limit (0.35). carton-seg-v1 mask scores on the SCD test split.
 */
export const MODEL_TESTS: ModelTests = {
  damage: {
    model: "damage-mobilenet-v3-large-v4",
    publicDamagedCaught: { hit: 406 - 14, of: 406 },
    publicIntactFlagged: { hit: 135, of: 511 },
    ownIntactFlagged: { hit: 9, of: 114 },
    realHolesCaught: { hit: 7, of: 7 },
    realOthersFlagged: { hit: 5, of: 21 },
  },
  outline: { model: "carton-seg-v1", recall: 0.9457, precision: 0.968, mAP50: 0.9764 },
};
