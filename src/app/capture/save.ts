/**
 * Turning a checked photo into what /api/checks saves: a smaller JPEG of the photo, the "What it
 * found" picture, and the check as a record (see savedCheckInput).
 */
import type { SavedCheckInput } from "@/lib/checks/saved";
import type { Area, CheckKind, Finding } from "@/lib/results/types";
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

export function toSavedInput(
  shot: { kind: CheckKind; layer: number | null; takenAt: string; auto: boolean },
  check: PhotoCheck,
  photo: { width: number; height: number },
): SavedCheckInput {
  const { result, markers, sharpness, measurement, markerMm, note, orientation, orientationNote } = check;
  const n = result.cartons.length;
  const findings: Finding[] = (orientation?.findings ?? []).map((f) => ({
    ...f,
    detail: f.detail.slice(0, 500),
    ...(f.area ? { area: clampArea(f.area) } : {}),
  }));
  const summary =
    orientation?.summary ?? (n === 0 ? "No cases found." : `${n} case${n === 1 ? "" : "s"} found; the alignment check didn't run.`);
  return {
    kind: shot.kind,
    layer: shot.kind === "layer" ? shot.layer : null,
    // Without an alignment result nothing was checked, so a person should look.
    verdict: orientation?.verdict ?? "review",
    summary: summary.slice(0, 2000),
    casesFound: n,
    capturedAt: shot.takenAt,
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
      modelMs: result.ms,
      scores: result.cartons.map((c) => Math.round(c.score * 100) / 100),
      auto: shot.auto,
    },
    photoWidth: photo.width,
    photoHeight: photo.height,
  };
}
