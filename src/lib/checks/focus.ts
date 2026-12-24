import type { Area } from "@/lib/results/types";
import { readLayout } from "@/lib/records/stack";

/**
 * The part of a photo to show: every case found and every problem marked on it, with a margin.
 * Fractions (0 to 1) of the photo's width and height, like `Area`; `aspect` is the window's own
 * width over height in photo pixels, so the frame showing it can take its shape.
 */
export interface Focus extends Area {
  aspect: number;
}

/** Room left around the cases, as a share of the longer side of what they cover. */
export const FOCUS_MARGIN = 0.08;
/** The window is never narrower or shorter than this share of the photo, so a lone small case isn't blown up. */
export const FOCUS_MIN = 0.25;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isArea = (a: unknown): a is Area => {
  const b = a as Partial<Area> | null | undefined;
  return !!b && finite(b.x) && finite(b.y) && finite(b.w) && finite(b.h) && b.w > 0 && b.h > 0;
};
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Widens [a, b] to at least `min` around its middle, kept inside 0..1. */
function atLeast(a: number, b: number, min: number): [number, number] {
  if (b - a >= min) return [a, b];
  const mid = (a + b) / 2;
  const lo = clamp01(Math.min(mid - min / 2, 1 - min));
  return [lo, lo + min];
}

/**
 * The window around these boxes on a photo of this shape (width / height). Null when there is
 * nothing to go on, or when the window would be the whole photo anyway.
 */
export function focusOn(boxes: readonly unknown[], aspect: number): Focus | null {
  const ok = boxes.filter(isArea);
  if (!ok.length || !finite(aspect) || aspect <= 0) return null;
  let x0 = clamp01(Math.min(...ok.map((b) => b.x)));
  let x1 = clamp01(Math.max(...ok.map((b) => b.x + b.w)));
  let y0 = clamp01(Math.min(...ok.map((b) => b.y)));
  let y1 = clamp01(Math.max(...ok.map((b) => b.y + b.h)));
  if (x1 <= x0 || y1 <= y0) return null;
  // The same margin in pixels both ways: x fractions are scaled by the photo's shape.
  const m = FOCUS_MARGIN * Math.max((x1 - x0) * aspect, y1 - y0);
  [x0, x1] = atLeast(clamp01(x0 - m / aspect), clamp01(x1 + m / aspect), FOCUS_MIN);
  [y0, y1] = atLeast(clamp01(y0 - m), clamp01(y1 + m), FOCUS_MIN);
  const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
  const w = x1 - x0;
  const h = y1 - y0;
  if (w > 0.98 && h > 0.98) return null;
  return { x: r4(x0), y: r4(y0), w: r4(w), h: r4(h), aspect: r4((w * aspect) / h) };
}

/**
 * The window for a saved check: its cases (details.layout) and where its findings are (an empty
 * slot, a gap, a damage spot), so nothing it flagged is cut off. Null on photos saved without a layout.
 */
export function focusOfCheck(details: Record<string, unknown> | null | undefined, findings: unknown): Focus | null {
  const layout = readLayout(details ?? undefined);
  if (!layout) return null;
  const marked = Array.isArray(findings)
    ? findings.flatMap((f) => {
        const g = f as { area?: unknown; spot?: unknown } | null;
        return g ? [g.area, g.spot] : [];
      })
    : [];
  return focusOn([...layout.cases, ...marked], layout.aspect);
}
