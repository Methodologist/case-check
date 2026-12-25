"use client";

/**
 * The shift report's charts. Verdicts always use the status colours with their icon and word (never colour alone);
 * every chart has a read-out on hover and keyboard focus and its numbers as a table.
 */
import Link from "next/link";
import { useState } from "react";
import { StackedColumns, useInBrowser } from "@/components/dashboard/verdict-columns";
import { VERDICT_LABEL, VerdictIcon } from "@/components/verdict";
import { withFrom } from "@/lib/back-link";
import { VERDICTS } from "@/lib/dashboard/stats";
import type { PalletMark, ShiftReport, Tally } from "@/lib/reports/shift";
import type { Verdict } from "@/lib/results/types";

const FILL: Record<Verdict, string> = { pass: "bg-good", review: "bg-warning", fail: "bg-critical" };
/** Text inside a status fill: white, or near-black on the yellow. */
const INK: Record<Verdict, string> = { pass: "text-white", review: "text-zinc-950", fail: "text-white" };
const ICON: Record<Verdict, string> = { pass: "✓", review: "!", fail: "✕" };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const sum = (t: Tally) => t.pass + t.review + t.fail;

function Legend() {
  return (
    <ul className="flex flex-wrap gap-4 text-xs text-muted" aria-label="Legend">
      {VERDICTS.map((v) => (
        <li key={v} className="flex items-center gap-1.5">
          <span aria-hidden className={`h-2.5 w-2.5 ${FILL[v]}`} />
          <VerdictIcon verdict={v} />
          <span className="text-zinc-300">{VERDICT_LABEL[v]}</span>
        </li>
      ))}
    </ul>
  );
}

function TableView({ children }: { children: React.ReactNode }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer select-none text-muted hover:text-zinc-200">Show these numbers as a table</summary>
      <div className="mt-3 max-h-72 overflow-auto border border-hairline">{children}</div>
    </details>
  );
}

/** Checks through the window, an hour (or a day) a column, in the viewer's time zone once in the browser. */
export function ShiftColumns({ timeline }: { timeline: ShiftReport["timeline"] }) {
  const inBrowser = useInBrowser();
  const timeZone = inBrowser ? undefined : "UTC";
  const zone = inBrowser ? "" : " (UTC)";
  const day = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone });
  const columns = timeline.buckets.map((b) => {
    const d = new Date(b.start);
    const hour = d.toLocaleTimeString(undefined, { hour: "numeric", timeZone });
    return timeline.unit === "hour"
      ? { key: b.start, label: hour, name: `${day(d)}, ${hour}`, pass: b.pass, review: b.review, fail: b.fail }
      : { key: b.start, label: day(d), pass: b.pass, review: b.review, fail: b.fail };
  });
  return <StackedColumns columns={columns} head={`${timeline.unit === "hour" ? "Hour" : "Day"}${zone}`} zone={zone} />;
}

/**
 * Several wholes on one count axis: a bar per row (a stage, a layer or a side), split into pass, review and fail with a
 * 2 px gap between parts. The total sits at the tip; each part's count and share show on hover or focus.
 */
export function VerdictBars({ rows, head }: { rows: ({ name: string } & Tally)[]; head: string }) {
  const [active, setActive] = useState<{ row: number; v: Verdict } | null>(null);
  const max = Math.max(1, ...rows.map(sum));
  return (
    <div className="flex flex-col gap-4">
      <Legend />
      <ul className="flex flex-col gap-3" onPointerLeave={() => setActive(null)}>
        {rows.map((r, i) => {
          const total = sum(r);
          const on = active?.row === i ? active.v : null;
          return (
            <li key={r.name} className="relative grid grid-cols-[minmax(6rem,9rem)_1fr] items-center gap-3">
              <span className="truncate text-sm text-zinc-300 first-letter:uppercase" title={r.name}>
                {r.name}
              </span>
              <span className="flex items-center gap-2">
                <span className="flex h-4 flex-1 border-l border-axis">
                  <span className="flex h-full gap-[2px]" style={{ width: `${(total / max) * 100}%` }}>
                    {VERDICTS.filter((v) => r[v] > 0).map((v) => (
                      <span
                        key={v}
                        tabIndex={0}
                        aria-label={`${r.name}: ${r[v]} ${VERDICT_LABEL[v].toLowerCase()} of ${total}, ${pct(r[v] / total)}`}
                        onPointerEnter={() => setActive({ row: i, v })}
                        onFocus={() => setActive({ row: i, v })}
                        onBlur={() => setActive(null)}
                        className={`${FILL[v]} block h-full min-w-[2px] outline-none transition focus-visible:ring-2 focus-visible:ring-white ${on === v ? "brightness-125" : ""}`}
                        style={{ flexGrow: r[v], flexBasis: 0 }}
                      />
                    ))}
                  </span>
                </span>
                <span className="w-8 text-right text-sm font-medium tabular-nums">{total}</span>
              </span>
              {on && (
                <span
                  role="status"
                  className="pointer-events-none absolute right-10 -top-1 z-10 -translate-y-full whitespace-nowrap border border-hairline bg-surface-raised/95 px-3 py-1.5 text-xs shadow-xl"
                >
                  <span aria-hidden className={`mr-2 inline-block h-0.5 w-3 align-middle ${FILL[on]}`} />
                  <span className="font-semibold tabular-nums text-white">{r[on]}</span>{" "}
                  <span className="text-muted">
                    {VERDICT_LABEL[on]} · {pct(r[on] / total)} of {total}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <TableView>
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="sticky top-0 bg-surface-raised text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {head}
              </th>
              {VERDICTS.map((v) => (
                <th key={v} scope="col" className="px-3 py-2 text-right font-medium">
                  {VERDICT_LABEL[v]}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-hairline">
                <th scope="row" className="px-3 py-1.5 font-normal text-zinc-300 first-letter:uppercase">
                  {r.name}
                </th>
                <td className="px-3 py-1.5 text-right">{r.pass}</td>
                <td className="px-3 py-1.5 text-right">{r.review}</td>
                <td className="px-3 py-1.5 text-right">{r.fail}</td>
                <td className="px-3 py-1.5 text-right font-medium">{sum(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </div>
  );
}

/**
 * Each pallet touched as a strip of squares, one per check in the order taken, marked with its verdict's colour and
 * icon. A square opens its check; hover or focus names where it looked.
 */
export function PalletStrips({ pallets }: { pallets: ShiftReport["pallets"] }) {
  const [active, setActive] = useState<{ row: number; mark: PalletMark } | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <Legend />
      <ul className="flex flex-col gap-2.5" onPointerLeave={() => setActive(null)}>
        {pallets.map((p, i) => (
          <li key={p.id} className="relative grid grid-cols-[minmax(6rem,9rem)_1fr] items-center gap-3">
            <span className="flex min-w-0 flex-col">
              <Link href={withFrom(`/pallets/${p.id}`, "/reports")} className="truncate text-sm text-zinc-200 underline decoration-zinc-600 underline-offset-2">
                {p.label}
              </Link>
              <span className="text-[11px] text-muted">
                {p.flow === "build" ? "Built" : "Broken down"}
                {p.finished ? ", finished" : ""}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-[2px]">
              {p.marks.map((m) => (
                <Link
                  key={m.id}
                  href={withFrom(`/checks/${m.id}`, "/reports")}
                  aria-label={`${p.label}, ${m.label}: ${VERDICT_LABEL[m.verdict]}. Open the check.`}
                  onPointerEnter={() => setActive({ row: i, mark: m })}
                  onFocus={() => setActive({ row: i, mark: m })}
                  onBlur={() => setActive(null)}
                  className={`${FILL[m.verdict]} ${INK[m.verdict]} inline-flex size-6 items-center justify-center text-[11px] font-bold outline-none transition hover:brightness-125 focus-visible:ring-2 focus-visible:ring-white`}
                >
                  <span aria-hidden>{ICON[m.verdict]}</span>
                </Link>
              ))}
              <span className="ml-2 text-xs tabular-nums text-muted">{p.checks}</span>
            </span>
            {active?.row === i && (
              <span
                role="status"
                className="pointer-events-none absolute left-[9.75rem] -top-1 z-10 -translate-y-full whitespace-nowrap border border-hairline bg-surface-raised/95 px-3 py-1.5 text-xs shadow-xl max-sm:left-24"
              >
                <span aria-hidden className={`mr-2 inline-block h-0.5 w-3 align-middle ${FILL[active.mark.verdict]}`} />
                <span className="font-semibold text-white">{VERDICT_LABEL[active.mark.verdict]}</span>{" "}
                <span className="text-muted">· {active.mark.label} · click to open</span>
              </span>
            )}
          </li>
        ))}
      </ul>
      <TableView>
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="sticky top-0 bg-surface-raised text-muted">
            <tr>
              {["Pallet", "Flow", "Checks", "Failed", "To review"].map((h, i) => (
                <th key={h} scope="col" className={`px-3 py-2 font-medium ${i > 1 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pallets.map((p) => (
              <tr key={p.id} className="border-t border-hairline">
                <th scope="row" className="px-3 py-1.5 font-normal text-zinc-300">
                  {p.label}
                </th>
                <td className="px-3 py-1.5">{`${p.flow === "build" ? "Built" : "Broken down"}${p.finished ? ", finished" : ""}`}</td>
                <td className="px-3 py-1.5 text-right">{p.checks}</td>
                <td className="px-3 py-1.5 text-right">{p.fail}</td>
                <td className="px-3 py-1.5 text-right">{p.review}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableView>
    </div>
  );
}
