"use client";

import { useState } from "react";
import { VERDICT_LABEL, VerdictIcon } from "@/components/verdict";
import { VERDICTS } from "@/lib/dashboard/stats";
import type { Verdict } from "@/lib/results/types";

const FILL: Record<Verdict, string> = { pass: "bg-good", review: "bg-warning", fail: "bg-critical" };
/** Text inside a status fill: white, or near-black on the yellow (palette rule). */
const INK: Record<Verdict, string> = { pass: "text-white", review: "text-zinc-950", fail: "text-white" };

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * One whole (the checks in view) split into pass, review and fail: a 28 px tall segmented bar,
 * each part's share printed inside where it fits, a legend naming the parts in order, and each
 * part's count and share on hover or keyboard focus.
 */
export function VerdictSplit({ counts }: { counts: Record<Verdict, number> }) {
  const total = VERDICTS.reduce((n, v) => n + counts[v], 0);
  const [active, setActive] = useState<Verdict | null>(null);
  if (total === 0) return null;
  const parts = VERDICTS.filter((v) => counts[v] > 0);
  return (
    <div className="flex flex-col gap-3">
      <div
        className="relative flex h-7 gap-[2px]"
        role="img"
        aria-label={VERDICTS.map((v) => `${VERDICT_LABEL[v]} ${counts[v]} (${pct(counts[v] / total)})`).join(", ")}
        onPointerLeave={() => setActive(null)}
      >
        {parts.map((v) => {
          const share = counts[v] / total;
          return (
            <div
              key={v}
              tabIndex={0}
              aria-label={`${VERDICT_LABEL[v]}: ${counts[v]} of ${total}, ${pct(share)}`}
              onPointerEnter={() => setActive(v)}
              onFocus={() => setActive(v)}
              onBlur={() => setActive(null)}
              className={`${FILL[v]} ${INK[v]} flex items-center rounded-[4px] px-2 text-xs font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-white ${active === v ? "brightness-110" : ""}`}
              style={{ flexGrow: counts[v], flexBasis: 0 }}
            >
              {/* Printed only where it fits; otherwise the read-out and the legend carry it. */}
              {share >= 0.12 && <span aria-hidden>{pct(share)}</span>}
            </div>
          );
        })}
        {active && (
          <p
            role="status"
            className="pointer-events-none absolute -top-2 left-1/2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-hairline bg-surface-raised/95 px-3 py-1.5 text-xs shadow-xl"
          >
            <span className="font-semibold tabular-nums text-white">{counts[active]}</span>{" "}
            <span className="text-muted">
              {VERDICT_LABEL[active]} · {pct(counts[active] / total)}
            </span>
          </p>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Legend">
        {VERDICTS.map((v) => (
          <li key={v} className="flex items-center gap-1.5 text-zinc-300">
            <VerdictIcon verdict={v} />
            {VERDICT_LABEL[v]}
            <span className="tabular-nums text-muted">{counts[v]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Problems found, ranked: one hue (it is one series), bars no thicker than 24 px with a rounded
 * end, the count at each tip, and the share of checks on hover or focus.
 */
export function ReasonBars({ reasons, checks }: { reasons: { code: string; label: string; count: number }[]; checks: number }) {
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(1, ...reasons.map((r) => r.count));
  return (
    <ul className="flex flex-col gap-3" onPointerLeave={() => setActive(null)}>
      {reasons.map((r) => (
        <li
          key={r.code}
          tabIndex={0}
          aria-label={`${r.label}: ${r.count} of ${checks} checks`}
          onPointerEnter={() => setActive(r.code)}
          onFocus={() => setActive(r.code)}
          onBlur={() => setActive(null)}
          className="group relative grid grid-cols-[minmax(7rem,10rem)_1fr] items-center gap-3 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-series-1"
        >
          <span className="truncate text-sm text-zinc-300">{r.label}</span>
          <span className="flex items-center gap-2">
            <span className="h-3 flex-1 border-l border-axis">
              <span
                className={`block h-full rounded-r-[4px] bg-series-1 transition ${active === r.code ? "brightness-125" : ""}`}
                style={{ width: `${(r.count / max) * 100}%` }}
              />
            </span>
            <span className="w-8 text-right text-sm font-medium tabular-nums">{r.count}</span>
          </span>
          {active === r.code && (
            <span
              role="status"
              className="pointer-events-none absolute right-10 -top-1 z-10 -translate-y-full whitespace-nowrap rounded-lg border border-hairline bg-surface-raised/95 px-3 py-1.5 text-xs shadow-xl"
            >
              <span className="font-semibold tabular-nums text-white">{pct(r.count / Math.max(1, checks))}</span>{" "}
              <span className="text-muted">of checks · {r.count} of {checks}</span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
