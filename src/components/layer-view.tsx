import Link from "next/link";
import type { LayerPattern, PalletSize } from "@/lib/results/patterns";
import type { Verdict } from "@/lib/results/types";
import { VERDICT_SVG } from "./verdict";

export interface LayerViewSlot {
  slot: number;
  /** false: nothing there (yet). */
  present: boolean;
  dxMm: number;
  dyMm: number;
  rotationDeg: number;
  verdict: Verdict | null;
  href?: string;
  /** Hover text. */
  title: string;
}

const ICON: Record<Verdict, string> = { pass: "", review: "!", fail: "✕" };

/**
 * One layer seen from above, drawn to scale in millimetres: the pallet, each planned slot as a
 * dashed outline, and each case where it was measured, coloured by its result.
 */
export function LayerView({
  pallet,
  layer,
  slots,
  caption,
}: {
  pallet: PalletSize;
  layer: LayerPattern;
  slots: LayerViewSlot[];
  caption: string;
}) {
  const pad = 60;
  const bySlot = new Map(slots.map((s) => [s.slot, s]));
  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`${-pad} ${-pad} ${pallet.lengthMm + 2 * pad} ${pallet.widthMm + 2 * pad}`}
        className="w-full max-w-xl"
        role="img"
        aria-label={caption}
      >
        <rect x={0} y={0} width={pallet.lengthMm} height={pallet.widthMm} rx={6} className="fill-pallet" />
        {layer.slots.map((r, i) => {
          const n = i + 1;
          const s = bySlot.get(n);
          const cx = r.x + r.w / 2 + (s?.dxMm ?? 0);
          const cy = r.y + r.h / 2 + (s?.dyMm ?? 0);
          const style = s?.verdict ? VERDICT_SVG[s.verdict] : null;
          const body = (
            <g>
              <title>{s?.title ?? `Slot ${n}: not placed yet`}</title>
              <rect
                x={r.x + 4}
                y={r.y + 4}
                width={r.w - 8}
                height={r.h - 8}
                rx={6}
                className="fill-none stroke-zinc-500"
                strokeWidth={3}
                strokeDasharray="14 10"
              />
              {s?.present && (
                <g transform={`translate(${cx} ${cy}) rotate(${s.rotationDeg})`}>
                  <rect
                    x={-r.w / 2 + 6}
                    y={-r.h / 2 + 6}
                    width={r.w - 12}
                    height={r.h - 12}
                    rx={8}
                    className={`${style ? style.stroke : "stroke-zinc-500"} fill-cardboard`}
                    strokeWidth={style && s.verdict !== "pass" ? 10 : 4}
                  />
                  {style && s.verdict !== "pass" && (
                    <rect x={-r.w / 2 + 6} y={-r.h / 2 + 6} width={r.w - 12} height={r.h - 12} rx={8} className={style.fill} />
                  )}
                </g>
              )}
              <text
                x={cx}
                y={cy}
                textAnchor="middle"
                dominantBaseline="central"
                className="fill-foreground font-sans"
                fontSize={64}
                fontWeight={600}
              >
                {n}
                {s?.verdict ? ` ${ICON[s.verdict]}` : ""}
              </text>
            </g>
          );
          return s?.href ? (
            <Link key={n} href={s.href} aria-label={s.title}>
              {body}
            </Link>
          ) : (
            <g key={n}>{body}</g>
          );
        })}
      </svg>
      <figcaption className="text-sm text-zinc-600 dark:text-zinc-400">{caption}</figcaption>
    </figure>
  );
}
