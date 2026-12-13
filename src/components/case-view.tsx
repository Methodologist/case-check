import type { CaseMeasurements, Sku } from "@/lib/results/types";

const TAPE_MM = 48;

/**
 * The top of a case, drawn to scale from its measurements: the flap seam as a dashed line and
 * the tape where the camera found it. Used when a result has no photo (sample data).
 */
export function CaseView({ m, sku }: { m: CaseMeasurements; sku: Sku }) {
  const pad = 30;
  const L = m.lengthMm;
  const W = m.widthMm;
  const seamY = W / 2;
  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`}
        className="w-full max-w-md"
        role="img"
        aria-label={`Top of the case, ${L.toFixed(0)} by ${W.toFixed(0)} mm, tape ${Math.abs(m.tapeOffsetMm).toFixed(0)} mm off the seam`}
      >
        <rect x={0} y={0} width={L} height={W} rx={4} className="fill-cardboard stroke-zinc-500" strokeWidth={2} />
        <g transform={`translate(${L / 2} ${seamY + m.tapeOffsetMm}) rotate(${m.tapeAngleDeg})`}>
          <rect x={-L / 2 - 20} y={-TAPE_MM / 2} width={L + 40} height={TAPE_MM} className="fill-amber-700/45" />
        </g>
        <line x1={0} y1={seamY} x2={L} y2={seamY} className="stroke-zinc-900 dark:stroke-zinc-100" strokeWidth={2} strokeDasharray="10 8" />
        <rect x={-pad} y={-pad} width={L + 2 * pad} height={W + 2 * pad} className="fill-none" />
      </svg>
      <figcaption className="text-sm text-zinc-600 dark:text-zinc-400">
        Drawn from the measurements: dashed line is the flap seam, the brown band is the tape. Expected size{" "}
        {sku.lengthMm} × {sku.widthMm} mm.
      </figcaption>
    </figure>
  );
}
