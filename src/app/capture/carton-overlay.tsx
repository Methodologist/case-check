"use client";

import { useEffect, useRef } from "react";
import { INPUT_SIZE } from "@/lib/vision/carton-seg";
import { heatAt } from "@/lib/vision/damage";
import { LIMITS, overLimit } from "@/lib/results/judge";
import type { Verdict } from "@/lib/results/types";
import { caseRect } from "@/lib/vision/layer";
import { fitOutline, insetPolygon } from "@/lib/vision/outline-fit";
import { IGNORED_TEXT } from "@/lib/vision/stack-grid";
import type { PhotoCheck } from "./photo-check";
import { caseName } from "./case-name";

/** Distinct, bright colours that read on top of brown cardboard. */
const COLOURS: [number, number, number][] = [
  [34, 197, 94],
  [59, 130, 246],
  [236, 72, 153],
  [250, 204, 21],
  [168, 85, 247],
  [6, 182, 212],
  [249, 115, 22],
  [244, 63, 94],
];
const MAX_WIDTH = 1280;
/** Orientation highlights: green in place, amber to look at, red rejected. */
const VERDICT_RGB: Record<Verdict, [number, number, number]> = {
  pass: [34, 197, 94],
  review: [245, 158, 11],
  fail: [239, 68, 68],
};
const UNCHECKED: [number, number, number] = [161, 161, 170];
/** Damage tags name the check and its verdict with the badges' icons, so colour is never the only cue. */
const DAMAGE_TAG: Record<Exclude<Verdict, "pass">, string> = { review: "! Review", fail: "✕ Fail" };

/**
 * The photo with each case the model found shaded, outlined and named by its code ("2-3" on a layer), the
 * markers OpenCV found, and, when a case was measured, its measured rectangle and size. Cases the
 * damage check flagged get a heatmap of where the model sees damage and a tag with their score and
 * verdict, in the verdict's colour (amber to look at, red rejected); they keep their original box.
 */
export function CartonOverlay({
  url,
  check,
  label,
  onDrawn,
  showHeat = true,
  plain = false,
  className = "h-auto w-full rounded-md bg-zinc-100 dark:bg-zinc-900",
}: {
  url: string;
  check: PhotoCheck;
  label: string;
  /**
   * A saved photo drawn again: a case without an alignment mark is outlined in calm grey with its saved
   * name, not in a colour of its own with the model's confidence (that view is for the live camera).
   */
  plain?: boolean;
  /** Draw the damage heatmap on flagged cases (the dashed box and score stay either way). */
  showHeat?: boolean;
  /** Called with the canvas once it is drawn (the camera page saves it with the photo). */
  onDrawn?: (canvas: HTMLCanvasElement) => void;
  /** How the canvas is shown (the drawing and what is saved stay the whole photo). */
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onDrawnRef = useRef(onDrawn);
  useEffect(() => {
    onDrawnRef.current = onDrawn;
  });
  const { result, markers, measurement, orientation, ignored, damage, names } = check;

  useEffect(() => {
    const img = new Image();
    let cancelled = false;
    img.onload = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (cancelled || !canvas || !ctx) return;
      // Canvas pixels per photo pixel: big photos are drawn smaller, small ones larger, so labels
      // keep the same size relative to the photo.
      const d = MAX_WIDTH / result.width;
      canvas.width = Math.round(result.width * d);
      canvas.height = Math.round(result.height * d);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      // All masks on one small image at the model's mask resolution, then stretched over the photo.
      const { width: mw, height: mh } = result.maskSize;
      const masks = new ImageData(mw, mh);
      // With an orientation check, each case is shaded by its verdict; otherwise by its number.
      const markOf = new Map(orientation?.marks.map((m) => [m.index, m]));
      const colourOf = (i: number) =>
        orientation ? (markOf.has(i) ? VERDICT_RGB[markOf.get(i)!.verdict] : UNCHECKED) : plain ? UNCHECKED : COLOURS[i % COLOURS.length];
      result.cartons.forEach((c, i) => {
        const [r, g, b] = colourOf(i);
        c.mask.forEach((on, p) => {
          if (on) masks.data.set([r, g, b, 110], p * 4);
        });
      });
      const small = new OffscreenCanvas(mw, mh);
      small.getContext("2d")?.putImageData(masks, 0, 0);
      // The mask grid covers the 640x640 letterboxed input; map that square back onto the photo.
      const { scale, padX, padY } = result.letterbox;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(small, (-padX / scale) * d, (-padY / scale) * d, (INPUT_SIZE / scale) * d, (INPUT_SIZE / scale) * d);

      // Damage: where the model sees it, on the cases it flagged only, inside each case's own mask.
      // Areas below the review level stay clear; the case's strongest areas are the most opaque.
      const heat = new ImageData(mw, mh);
      const review = LIMITS.damageScore.review;
      result.cartons.forEach((c, i) => {
        const v = damage?.cases[i];
        if (!showHeat || !c.damage || !v || v === "pass") return;
        const [r, g, b] = VERDICT_RGB[v];
        for (let y = 0; y < mh; y++) {
          for (let x = 0; x < mw; x++) {
            const p = y * mw + x;
            if (!c.mask[p]) continue;
            const ix = ((x + 0.5) * INPUT_SIZE) / mw;
            const iy = ((y + 0.5) * INPUT_SIZE) / mh;
            const a = heatAt(c.damage, { x: (ix - padX) / scale, y: (iy - padY) / scale }, review);
            if (a > 0) heat.data.set([r, g, b, Math.round(25 + a * a * 205)], p * 4);
          }
        }
      });
      small.getContext("2d")?.putImageData(heat, 0, 0);
      ctx.drawImage(small, (-padX / scale) * d, (-padY / scale) * d, (INPUT_SIZE / scale) * d, (INPUT_SIZE / scale) * d);

      const line = Math.max(2, Math.round(canvas.width / 400));
      const fontPx = line * 10;
      ctx.font = `600 ${fontPx}px system-ui, sans-serif`;
      ctx.textBaseline = "top";
      /** Draws a label; returns where it went. */
      const tag = (text: string, x: number, y: number, bg: string, fg: string) => {
        const pad = line * 2;
        const w = ctx.measureText(text).width + pad * 2;
        const h = fontPx + pad * 2;
        const top = Math.max(0, Math.min(canvas.height - h, y));
        const left = Math.max(0, Math.min(canvas.width - w, x));
        ctx.fillStyle = bg;
        ctx.fillRect(left, top, w, h);
        ctx.fillStyle = fg;
        ctx.fillText(text, left + pad, top + pad);
        return { left, top, right: left + w, bottom: top + h };
      };

      const poly = (pts: readonly { x: number; y: number }[]) => {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p.x * d, p.y * d) : ctx.moveTo(p.x * d, p.y * d)));
        ctx.closePath();
      };

      // Planned slots (layer checks): dashed white where each case should be; empty ones in red.
      for (const s of orientation?.planned ?? []) {
        poly(s.corners);
        if (!s.present) {
          ctx.fillStyle = "rgb(239 68 68 / 0.35)";
          ctx.fill();
        }
        ctx.setLineDash([line * 3, line * 3]);
        ctx.strokeStyle = s.present ? "#fff" : "rgb(239 68 68)";
        ctx.lineWidth = line;
        ctx.stroke();
        ctx.setLineDash([]);
        if (!s.present) {
          const cx = s.corners.reduce((a, p) => a + p.x, 0) / 4, cy = s.corners.reduce((a, p) => a + p.y, 0) / 4;
          tag(`Slot ${s.slot} empty`, cx * d - fontPx * 3, cy * d - fontPx / 2, "rgb(239 68 68)", "#fff");
        }
      }

      // A case's outline sits just inside the edge of its shading: drawn on the edge, half the line
      // would lie outside it. (Photo pixels; the outer black edge of the line meets the shading's.)
      const inside = (pts: readonly { x: number; y: number }[], width: number) => insetPolygon(pts, width / 2 / d);

      // Each checked case: its outline in its verdict colour and a line along its long side, so
      // a turned case shows at a glance.
      for (const m of orientation?.marks ?? []) {
        const [r, g, b] = VERDICT_RGB[m.verdict];
        const outline = inside(m.corners, line * 3);
        for (const [colour, width] of [["#000", line * 3], [`rgb(${r} ${g} ${b})`, line * 1.5]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          poly(outline);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(m.axis[0].x * d, m.axis[0].y * d);
          ctx.lineTo(m.axis[1].x * d, m.axis[1].y * d);
          ctx.stroke();
        }
        const w = ctx.measureText(m.text).width;
        tag(m.text, m.center.x * d - w / 2, m.center.y * d + line * 2, `rgb(${r} ${g} ${b})`, m.verdict === "fail" ? "#fff" : "#000");
      }

      // Creases between front and side faces: a dashed white line down the case.
      for (const m of orientation?.marks ?? []) {
        if (!m.crease) continue;
        ctx.setLineDash([line * 2, line * 2]);
        for (const [colour, width] of [["#000", line * 2], ["#fff", line]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(m.crease[0].x * d, m.crease[0].y * d);
          ctx.lineTo(m.crease[1].x * d, m.crease[1].y * d);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      // Gaps between neighbouring fronts that are out of line: a bar across the gap.
      for (const g of orientation?.gaps ?? []) {
        const [r, gr, b] = VERDICT_RGB[g.verdict];
        const x0 = Math.min(g.x0, g.x1) * d, x1 = Math.max(g.x0, g.x1, g.x0 + 1) * d;
        const y0 = g.y0 * d, y1 = g.y1 * d;
        poly(g.corners ?? [{ x: g.x0, y: g.y0 }, { x: Math.max(g.x1, g.x0 + 1), y: g.y0 }, { x: Math.max(g.x1, g.x0 + 1), y: g.y1 }, { x: g.x0, y: g.y1 }]);
        ctx.fillStyle = `rgb(${r} ${gr} ${b} / 0.55)`;
        ctx.fill();
        ctx.strokeStyle = "#000";
        ctx.lineWidth = line;
        ctx.stroke();
        const w = ctx.measureText(g.text).width;
        tag(g.text, (x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - fontPx / 2, `rgb(${r} ${gr} ${b})`, g.verdict === "fail" ? "#fff" : "#000");
      }

      result.cartons.forEach((c, i) => {
        if (orientation) return; // the rectangles above replace the plain boxes
        const [r, g, b] = plain ? UNCHECKED : COLOURS[i % COLOURS.length];
        const [x1, y1] = c.box.map((v) => v * d);
        const rect = caseRect(c);
        const corners = rect
          ? fitOutline(c.outline.points, rect)
          : [{ x: c.box[0], y: c.box[1] }, { x: c.box[2], y: c.box[1] }, { x: c.box[2], y: c.box[3] }, { x: c.box[0], y: c.box[3] }];
        ctx.strokeStyle = `rgb(${r} ${g} ${b})`;
        ctx.lineWidth = line;
        poly(inside(corners, line));
        ctx.stroke();
        tag(plain ? caseName({ names }, i) : `${caseName({ names }, i)}  ${Math.round(c.score * 100)}%`, x1, y1 - fontPx - line * 4, `rgb(${r} ${g} ${b})`, "#000");
      });

      // Damage tags: the verdict and score at the case's top left, over its original box (no box of
      // their own). Where outlines overlap, a tag that would land on another is left off (the list has
      // them all).
      const damageTags: { left: number; top: number; right: number; bottom: number }[] = [];
      result.cartons.forEach((c, i) => {
        const v = damage?.cases[i];
        if (!c.damage || !v || v === "pass") return;
        const [r, g, b] = VERDICT_RGB[v];
        const [x1, y1] = c.box.map((n) => n * d);
        // Enough digits that the score visibly passes its limit (0.7034 reads 0.703, not 0.70).
        const text = `${DAMAGE_TAG[v]}: damage ${overLimit(c.damage.score, LIMITS.damageScore[v], 2)}`;
        const at = { left: x1 + line * 2, top: y1 + line * 2, right: x1 + line * 6 + ctx.measureText(text).width, bottom: y1 + line * 6 + fontPx };
        if (damageTags.some((t) => at.left < t.right && t.left < at.right && at.top < t.bottom && t.top < at.bottom)) return;
        damageTags.push(tag(text, at.left, at.top, `rgb(${r} ${g} ${b})`, v === "fail" ? "#fff" : "#000"));
      });

      // Outlines left out of the load (stack photos): grey and dashed, with the reason, so it is
      // plain what was ignored and why.
      // Neighbouring ignored outlines (a pallet's deck in pieces) share one label, not a pile of them.
      const labels: { left: number; top: number; right: number; bottom: number }[] = [];
      for (const g of ignored) {
        const [x1, y1, x2, y2] = g.box.map((v) => v * d);
        ctx.setLineDash([line * 3, line * 2]);
        for (const [colour, width] of [["#000", line * 2.5], ["rgb(161 161 170)", line]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        }
        ctx.setLineDash([]);
        const text = IGNORED_TEXT[g.reason];
        const w = ctx.measureText(text).width + line * 4;
        const at = { left: x1, top: y2 + line * 2, right: x1 + w, bottom: y2 + line * 6 + fontPx };
        if (labels.some((r) => at.left < r.right && r.left < at.right && at.top < r.bottom && r.top < at.bottom)) continue;
        labels.push(tag(text, at.left, at.top, "rgb(161 161 170)", "#000"));
      }

      // Markers: white outline over black, so it shows on any background.
      for (const m of markers) {
        for (const [colour, width] of [["#000", line * 2.5], ["#fff", line]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          ctx.beginPath();
          m.corners.forEach((p, i) => (i ? ctx.lineTo(p.x * d, p.y * d) : ctx.moveTo(p.x * d, p.y * d)));
          ctx.closePath();
          ctx.stroke();
        }
      }

      if (measurement) {
        const pts = measurement.rect.corners.map((p) => ({ x: p.x * d, y: p.y * d }));
        for (const [colour, width] of [["#000", line * 3], ["#fff", line * 1.5]] as const) {
          ctx.strokeStyle = colour;
          ctx.lineWidth = width;
          ctx.setLineDash(colour === "#fff" ? [line * 4, line * 3] : []);
          ctx.beginPath();
          pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          ctx.stroke();
        }
        ctx.setLineDash([]);
        const c = measurement.rect.center;
        tag(`${Math.round(measurement.lengthMm)} × ${Math.round(measurement.widthMm)} mm`, c.x * d - fontPx * 3, c.y * d, "#fff", "#000");
      }
      onDrawnRef.current?.(canvas);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url, result, markers, measurement, orientation, ignored, damage, names, showHeat, plain]);

  const n = result.cartons.length;
  const size = measurement ? `, measured ${Math.round(measurement.lengthMm)} by ${Math.round(measurement.widthMm)} mm` : "";
  const placed = orientation ? `. ${orientation.summary}` : "";
  const damaged = damage ? `. ${damage.summary}` : "";
  const left = ignored.length ? `. ${ignored.length} outline${ignored.length === 1 ? "" : "s"} ignored as not part of the load` : "";
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${label}: ${n === 0 ? "no cases found" : `${n} case${n === 1 ? "" : "s"} outlined`}${size}${placed}${damaged}${left}`}
      className={className}
    />
  );
}
