"use client";

import { useEffect, useMemo, useRef } from "react";
import { focusOfCheck, type Focus } from "@/lib/checks/focus";
import { INPUT_SIZE } from "@/lib/vision/carton-seg";
import { heatAt } from "@/lib/vision/damage";
import { LIMITS, overLimit } from "@/lib/results/judge";
import type { Verdict } from "@/lib/results/types";
import { caseCorners } from "@/lib/vision/case-shape";
import { insetPolygon } from "@/lib/vision/outline-fit";
import { IGNORED_TEXT } from "@/lib/vision/stack-grid";
import { casesWithoutCode, codeLetter, codesHeadline, formatLabel, groupCodes, quadBox, type Quad, type SeenCode, type UnreadCode } from "@/lib/checks/codes";
import type { PhotoCheck } from "./photo-check";
import { caseName } from "./case-name";
import { layoutOf, savedFindings } from "./save";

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
  className = "h-auto w-full bg-zinc-100 dark:bg-zinc-900",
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
  const { result, markers, measurement, orientation, ignored, damage, names, codes, codesUnread } = check;
  // The window the saved pages frame this picture on (the cases and what was marked), worked out as they do.
  const focus = useMemo(() => focusOfCheck({ layout: layoutOf(check) }, savedFindings(check)), [check]);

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

      const poly = (pts: readonly { x: number; y: number }[]) => {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p.x * d, p.y * d) : ctx.moveTo(p.x * d, p.y * d)));
        ctx.closePath();
      };

      // Each case's mask, at the model's coarse mask resolution, stretched over the photo. The mask
      // spills past the case where the model's shape is rough (onto the floor, a shadow), and the
      // stretching blurs it further, so each case's shading is trimmed to its whole fitted outline
      // (front and side faces both; the marked outline of a side photo is the front only).
      const { width: mw, height: mh } = result.maskSize;
      const shade = new ImageData(mw, mh);
      const small = new OffscreenCanvas(mw, mh);
      const sctx = small.getContext("2d");
      // The mask grid covers the 640x640 letterboxed input; map that square back onto the photo.
      const { scale, padX, padY } = result.letterbox;
      ctx.imageSmoothingEnabled = true;
      const edges = result.cartons.map(caseCorners);
      /** Fills `shade` for case `i` (false: nothing to draw), then draws it trimmed to the case. */
      const paint = (i: number, fill: (x: number, y: number, p: number) => boolean) => {
        shade.data.fill(0);
        let any = false;
        for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) any = fill(x, y, y * mw + x) || any;
        if (!any || !sctx) return;
        sctx.putImageData(shade, 0, 0);
        ctx.save();
        if (edges[i]) {
          poly(edges[i]!);
          ctx.clip();
        }
        ctx.drawImage(small, (-padX / scale) * d, (-padY / scale) * d, (INPUT_SIZE / scale) * d, (INPUT_SIZE / scale) * d);
        ctx.restore();
      };

      // With an orientation check, each case is shaded by its verdict; otherwise by its number.
      const markOf = new Map(orientation?.marks.map((m) => [m.index, m]));
      const colourOf = (i: number) =>
        orientation ? (markOf.has(i) ? VERDICT_RGB[markOf.get(i)!.verdict] : UNCHECKED) : plain ? UNCHECKED : COLOURS[i % COLOURS.length];
      result.cartons.forEach((c, i) => {
        const [r, g, b] = colourOf(i);
        paint(i, (_x, _y, p) => {
          if (!c.mask[p]) return false;
          shade.data.set([r, g, b, 110], p * 4);
          return true;
        });
      });

      // Damage: where the model sees it, on the cases it flagged only, inside each case's own mask.
      // Areas below the review level stay clear; the case's strongest areas are the most opaque.
      const review = LIMITS.damageScore.review;
      result.cartons.forEach((c, i) => {
        const v = damage?.cases[i];
        if (!showHeat || !c.damage || !v || v === "pass") return;
        const [r, g, b] = VERDICT_RGB[v];
        const dmg = c.damage;
        paint(i, (x, y, p) => {
          if (!c.mask[p]) return false;
          const ix = ((x + 0.5) * INPUT_SIZE) / mw;
          const iy = ((y + 0.5) * INPUT_SIZE) / mh;
          const a = heatAt(dmg, { x: (ix - padX) / scale, y: (iy - padY) / scale }, review);
          if (a <= 0) return false;
          shade.data.set([r, g, b, Math.round(25 + a * a * 205)], p * 4);
          return true;
        });
      });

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
        // See-through enough that the seam under it stays visible.
        ctx.fillStyle = `rgb(${r} ${gr} ${b} / 0.3)`;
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
        const corners = edges[i] ?? [{ x: c.box[0], y: c.box[1] }, { x: c.box[2], y: c.box[1] }, { x: c.box[2], y: c.box[3] }, { x: c.box[0], y: c.box[3] }];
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

      if (codes) drawCodes(ctx, { codes, unread: codesUnread ?? [], result, names, d, line, fontPx, tag, poly, focus });
      onDrawnRef.current?.(canvas);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url, result, markers, measurement, orientation, ignored, damage, names, codes, codesUnread, showHeat, plain, focus]);

  const n = result.cartons.length;
  const size = measurement ? `, measured ${Math.round(measurement.lengthMm)} by ${Math.round(measurement.widthMm)} mm` : "";
  const placed = orientation ? `. ${orientation.summary}` : "";
  const damaged = damage ? `. ${damage.summary}` : "";
  const left = ignored.length ? `. ${ignored.length} outline${ignored.length === 1 ? "" : "s"} ignored as not part of the load` : "";
  const coded = codes?.length || codesUnread?.length ? `. ${codesHeadline(groupCodes(codes ?? []))}${codesUnread?.length ? ` ${codesUnread.length} more seen but not readable` : ""}` : "";
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={`${label}: ${n === 0 ? "no cases found" : `${n} case${n === 1 ? "" : "s"} outlined`}${size}${placed}${damaged}${left}${coded}`}
      className={className}
    />
  );
}

type TagFn = (text: string, x: number, y: number, bg: string, fg: string) => { left: number; top: number; right: number; bottom: number };

/** Codes read are outlined green (amber tag when the code differs from the rest); seen but unreadable, yellow. */
const CODE_READ = "rgb(34 197 94)";
const CODE_ODD = "rgb(245 158 11)";
const CODE_UNREAD = "rgb(250 204 21)";

/** A long code shortened for the picture: its start and its end, where codes usually differ. */
const shortCode = (t: string) => (t.length > 30 ? `${t.slice(0, 13)}…${t.slice(-13)}` : t);
const listCases = (cases: readonly string[]) => (cases.length > 6 ? `${cases.slice(0, 6).join(", ")} +${cases.length - 6}` : cases.join(", "));

/**
 * The barcodes and QR codes on the picture: each code read outlined in green with its letter (the list's
 * row), a code that differs from the most common one tagged amber with ≠; a label OpenCV's finder saw but
 * nothing could read, outlined yellow; a case with no code where others have one, framed in dashed yellow.
 * Then the list, in the top left of the window the saved pages show (`focus`; the whole picture when they show
 * it whole), so it is in view wherever the picture is shown. Shapes and tags say it too, not colour alone.
 */
function drawCodes(
  ctx: CanvasRenderingContext2D,
  {
    codes,
    unread,
    result,
    names,
    d,
    line,
    fontPx,
    tag,
    poly,
    focus,
  }: {
    codes: SeenCode[];
    unread: UnreadCode[];
    result: PhotoCheck["result"];
    names: PhotoCheck["names"];
    d: number;
    line: number;
    fontPx: number;
    tag: TagFn;
    poly: (pts: readonly { x: number; y: number }[]) => void;
    focus: Focus | null;
  },
) {
  const groups = groupCodes(codes);
  const differ = groups.length > 1;
  const letter = new Map(groups.map((g, i) => [g.text, codeLetter(i)]));
  const odd = (text: string) => differ && groups[0].text !== text;
  const px = (q: Quad) => q.map(([x, y]) => ({ x: x * result.width, y: y * result.height }));
  const above = (q: Quad) => {
    const [x0, y0] = quadBox(q);
    return [x0 * result.width * d, y0 * result.height * d - fontPx - line * 5] as const;
  };
  const outline = (q: Quad, colour: string) => {
    for (const [c, w] of [["#000", line * 3], [colour, line * 1.5]] as const) {
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      poly(px(q));
      ctx.stroke();
    }
  };
  for (const c of codes) {
    if (!c.quad) continue;
    outline(c.quad, CODE_READ);
    tag(`${letter.get(c.text)}${odd(c.text) ? " ≠" : ""}`, ...above(c.quad), odd(c.text) ? CODE_ODD : CODE_READ, "#000");
  }
  for (const u of unread) {
    outline(u.quad, CODE_UNREAD);
    tag("? Can't read", ...above(u.quad), CODE_UNREAD, "#000");
  }

  // Cases with nothing on them, when other cases have codes: a dashed yellow frame just inside the case.
  const caseNames = result.cartons.map((_, i) => caseName({ names }, i));
  const missing = casesWithoutCode(caseNames, codes, unread);
  result.cartons.forEach((c, i) => {
    if (!missing.includes(caseNames[i])) return;
    const inset = (line * 8) / d;
    const [x0, y0, x1, y1] = c.box;
    ctx.setLineDash([line * 3, line * 2]);
    for (const [colour, w] of [["#000", line * 2.5], [CODE_UNREAD, line]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = w;
      ctx.strokeRect((x0 + inset) * d, (y0 + inset) * d, (x1 - x0 - 2 * inset) * d, (y1 - y0 - 2 * inset) * d);
    }
    ctx.setLineDash([]);
    tag("– No code", (x0 + inset) * d + line * 2, (y0 + inset) * d + line * 2, CODE_UNREAD, "#000");
  });

  if (!codes.length && !unread.length) return;
  // The list: what was read, one row per distinct code (the letters on the picture), then what wasn't.
  // As large as the case labels: it is read on the framed picture, often on a phone.
  const small = Math.round(fontPx);
  const font = ctx.font;
  ctx.font = `600 ${small}px system-ui, sans-serif`;
  type Row = { chip?: string; chipBg?: string; text: string; colour: string };
  const rows: Row[] = [{ text: codesHeadline(groups), colour: "#d4d4d8" }];
  groups.forEach((g, i) =>
    rows.push({
      chip: `${codeLetter(i)}${odd(g.text) ? " ≠" : ""}`,
      chipBg: odd(g.text) ? CODE_ODD : CODE_READ,
      text: [formatLabel(g.formats[0]), shortCode(g.text), listCases(g.cases), g.offCase ? `${g.offCase} not on a case` : ""].filter(Boolean).join("  ·  "),
      colour: odd(g.text) ? CODE_ODD : "#fff",
    }),
  );
  if (unread.length) rows.push({ chip: "?", chipBg: CODE_UNREAD, text: `Can't read: ${listCases(unread.map((u) => u.case ?? "not on a case"))}`, colour: CODE_UNREAD });
  if (missing.length) rows.push({ chip: "–", chipBg: CODE_UNREAD, text: `No code: ${listCases(missing)}`, colour: CODE_UNREAD });
  const pad = line * 3;
  const gap = line * 2;
  const rowH = small + line * 3;
  const chipW = Math.max(0, ...rows.map((r) => (r.chip ? ctx.measureText(r.chip).width + line * 3 : 0)));
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const view = focus ?? { x: 0, y: 0, w: 1, h: 1 };
  const w = Math.min(view.w * W - line * 4, pad * 2 + Math.max(...rows.map((r) => (r.chip ? chipW + gap : 0) + ctx.measureText(r.text).width)));
  const h = pad * 2 + rows.length * rowH;
  const left = view.x * W + line * 2;
  const top = view.y * H + line * 2;
  ctx.fillStyle = "rgb(0 0 0 / 0.72)";
  ctx.fillRect(left, top, w, h);
  ctx.textBaseline = "top";
  rows.forEach((r, k) => {
    const y = top + pad + k * rowH;
    let x = left + pad;
    if (r.chip && r.chipBg) {
      ctx.fillStyle = r.chipBg;
      ctx.fillRect(x, y, chipW, small + line * 2);
      ctx.fillStyle = "#000";
      ctx.fillText(r.chip, x + line * 1.5, y + line);
      x += chipW + gap;
    }
    ctx.fillStyle = r.colour;
    ctx.fillText(r.text, x, y + line, Math.max(1, left + w - pad - x));
  });
  ctx.font = font;
}
