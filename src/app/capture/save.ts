/**
 * Turning a checked photo into what /api/checks saves: a smaller JPEG of the photo, the "What it
 * found" picture, and the check as a record (see savedCheckInput).
 */
import { worst } from "@/components/verdict";
import type { SavedCheckInput } from "@/lib/checks/saved";
import type { Area, CheckKind, Finding, Verdict } from "@/lib/results/types";
import type { PhotoCheck } from "./capture-client";

export interface Shrunk {
  blob: Blob;
  width: number;
  height: number;
}

function toJpeg(canvas: HTMLCanvasElement, quality = 0.85): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo couldn't be encoded."))), "image/jpeg", quality),
  );
}

/** The photo upright (EXIF orientation applied) with its long side at most `side` pixels. */
export async function shrinkJpeg(blob: Blob, side: number): Promise<Shrunk> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { blob: await toJpeg(canvas), width: canvas.width, height: canvas.height };
}

/** The drawn "What it found" canvas as a JPEG, or null if it was never drawn. */
export async function canvasJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return canvas.width > 0 && canvas.height > 0 ? toJpeg(canvas) : null;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function clampArea(a: Area): Area {
  const x = clamp01(a.x);
  const y = clamp01(a.y);
  return { x, y, w: clamp01(Math.min(a.w, 1 - x)), h: clamp01(Math.min(a.h, 1 - y)) };
}

/**
 * One verdict for the photo: the worst of the checks that ran. If none ran nothing was checked, so
 * a person should look; a damage check that failed or wasn't on the server leaves the cases
 * unlooked-at, so review too. The camera page's stack light uses the same answer.
 */
export function overallVerdict(check: PhotoCheck): Verdict {
  const n = check.result.cartons.length;
  return worst(check.orientation?.verdict, check.damage?.verdict, n > 0 && !check.damage && check.damageNote ? "review" : null) ?? "review";
}

export function toSavedInput(
  shot: { kind: CheckKind; layer: number | null; takenAt: string; auto: boolean; palletId?: string | null },
  check: PhotoCheck,
  photo: { width: number; height: number },
): SavedCheckInput {
  const { result, markers, sharpness, measurement, markerMm, note, orientation, orientationNote, damage, damageNote } = check;
  const n = result.cartons.length;
  const findings: Finding[] = [...(orientation?.findings ?? []), ...(damage?.findings ?? [])].map((f) => ({
    ...f,
    detail: f.detail.slice(0, 500),
    ...(f.area ? { area: clampArea(f.area) } : {}),
  }));
  const ran = [orientation?.summary, damage?.summary].filter((t): t is string => !!t);
  const summary = ran.length
    ? ran.join(". ")
    : n === 0
      ? "No cases found."
      : `${n} case${n === 1 ? "" : "s"} found; neither the alignment nor the damage check ran.`;
  return {
    kind: shot.kind,
    layer: shot.kind === "layer" ? shot.layer : null,
    verdict: overallVerdict(check),
    summary: summary.slice(0, 2000),
    casesFound: n,
    capturedAt: shot.takenAt,
    palletId: shot.palletId ?? null,
    findings: findings.slice(0, 200),
    details: {
      basis: orientation?.basis ?? null,
      markers: markers.map((m) => m.id),
      markerMm,
      sharpness,
      measurement: measurement
        ? { lengthMm: measurement.lengthMm, widthMm: measurement.widthMm, resolutionMm: measurement.resolutionMm, skew: measurement.skew }
        : null,
      note,
      orientationNote,
      damageNote,
      // Each check's own result, for the badges on the saved page (null: didn't run).
      checks: { alignment: orientation?.verdict ?? null, damage: damage?.verdict ?? null },
      damageModel: result.damage.status === "ran" ? result.damage.model : null,
      // Only cases the damage check judged: a cut-off case's score is not a reading of the case.
      damageScores: result.cartons.map((c, i) => (c.damage && damage?.cases[i] ? Math.round(c.damage.score * 100) / 100 : null)),
      modelMs: result.ms,
      scores: result.cartons.map((c) => Math.round(c.score * 100) / 100),
      auto: shot.auto,
    },
    photoWidth: photo.width,
    photoHeight: photo.height,
  };
}
