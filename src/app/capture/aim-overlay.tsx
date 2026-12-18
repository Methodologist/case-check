"use client";

import { useEffect, useRef } from "react";
import { blocker, type AimCheck, type AimReading } from "@/lib/vision/aim";

/**
 * Drawn over the live video: the markers OpenCV sees (green when seen straight on, amber when
 * tilted) and the case boxes from the model's latest look. The video is shown "object-contain",
 * so frame pixels are mapped into the letterboxed area it actually occupies.
 */
export function AimOverlay({ reading, checks }: { reading: AimReading | null; checks: AimCheck[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!reading) return;

    const s = Math.min(cw / reading.width, ch / reading.height);
    const ox = (cw - reading.width * s) / 2, oy = (ch - reading.height * s) / 2;
    const X = (x: number) => ox + x * s, Y = (y: number) => oy + y * s;

    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
    for (const [x1, y1, x2, y2] of reading.cases ?? []) ctx.strokeRect(X(x1), Y(y1), (x2 - x1) * s, (y2 - y1) * s);
    ctx.setLineDash([]);

    const tiltOk = checks.find((c) => c.key === "tilt")?.state !== "fix";
    ctx.lineWidth = 3;
    ctx.strokeStyle = tiltOk ? "rgb(34, 197, 94)" : "rgb(245, 158, 11)";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.font = "600 13px system-ui, sans-serif";
    for (const m of reading.markers) {
      ctx.beginPath();
      m.corners.forEach((p, i) => (i ? ctx.lineTo(X(p.x), Y(p.y)) : ctx.moveTo(X(p.x), Y(p.y))));
      ctx.closePath();
      ctx.stroke();
      ctx.fillText(`#${m.id}`, X(m.corners[0].x), Y(m.corners[0].y) - 6);
    }
  }, [reading, checks]);

  return <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}

const ICON = { ok: "✓", note: "–", fix: "!", waiting: "…" } as const;
const TONE = {
  ok: "text-emerald-700 dark:text-emerald-400",
  note: "text-zinc-600 dark:text-zinc-400",
  fix: "text-amber-700 dark:text-amber-400",
  waiting: "text-zinc-500",
} as const;

/** The checklist under the video, with one headline: what to fix first, or "ready". */
export function AimChecklist({ checks, ready, error }: { checks: AimCheck[]; ready: boolean; error: string | null }) {
  const first = blocker(checks);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800" aria-live="polite">
      <p className={`font-semibold ${ready ? TONE.ok : "text-zinc-800 dark:text-zinc-200"}`}>
        {error ? `Live check unavailable: ${error}` : ready ? "Lined up: take the photo" : first ? first.message : "Starting the live check…"}
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {checks.map((c) => (
          <li key={c.key} className={TONE[c.state]}>
            <span aria-hidden className="mr-1 inline-block w-3 text-center font-bold">
              {ICON[c.state]}
            </span>
            {c.message}
          </li>
        ))}
      </ul>
    </div>
  );
}
