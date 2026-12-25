"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { VERDICT_LABEL, VerdictIcon } from "@/components/verdict";
import { bucketChecks, type DashboardRow, RANGES, type RangeKey, VERDICTS } from "@/lib/dashboard/stats";
import type { Verdict } from "@/lib/results/types";

const FILL: Record<Verdict, string> = { pass: "bg-good", review: "bg-warning", fail: "bg-critical" };
const PLOT_H = 176;

/** One column: a stretch of time and its checks by verdict. `label` is the short axis text. */
export interface ColumnData {
  key: string;
  label: string;
  /** The full name for the read-out and the table, when the axis label is shortened ("Dec 23, 6 AM" for "6 AM"). */
  name?: string;
  pass: number;
  review: number;
  fail: number;
}

const noSubscribe = () => () => {};
/** False while the server renders (it doesn't know the viewer's time zone), true in the browser. */
export const useInBrowser = () => useSyncExternalStore(noSubscribe, () => true, () => false);

/** Round a count up to a clean axis top with at most four steps: 1, 2, 5 times a power of ten. */
function axis(max: number): { top: number; ticks: number[] } {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw && Number.isInteger(s)) ?? Math.ceil(raw);
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: top / step + 1 }, (_, i) => i * step) };
}

function label(key: string, unit: "hour" | "day"): string {
  const [y, m, rest] = key.split("-");
  const [d, h] = rest.split("T");
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h ?? 0)));
  return unit === "hour"
    ? date.toLocaleTimeString(undefined, { hour: "numeric", timeZone: "UTC" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * Checks per day (or per hour) stacked by verdict. One axis, columns no wider than 24 px with a
 * 2 px gap between segments, a legend that pairs each colour with its icon and word, a read-out on
 * hover and keyboard focus, and the same numbers as a table.
 */
export function VerdictColumns({
  rows,
  range,
  nowIso,
}: {
  rows: Pick<DashboardRow, "captured_at" | "verdict">[];
  range: RangeKey;
  nowIso: string;
}) {
  const inBrowser = useInBrowser();
  const unit = RANGES[range].unit;
  const buckets = useMemo(
    () => bucketChecks(rows, range, new Date(nowIso), inBrowser ? (ms) => new Date(ms).getTimezoneOffset() : () => 0),
    [rows, range, nowIso, inBrowser],
  );
  const zone = inBrowser ? "" : " (UTC)";
  const columns = buckets.map((b) => ({ key: b.key, label: label(b.key, unit), pass: b.pass, review: b.review, fail: b.fail }));
  return <StackedColumns columns={columns} head={`${unit === "hour" ? "Hour" : "Day"}${zone}`} zone={zone} />;
}

/**
 * Columns stacked by verdict on one count axis: the plot, about seven time labels, a legend, a read-out on hover and
 * keyboard focus, and the same numbers as a table (newest first). `zone` follows each name, e.g. " (UTC)".
 */
export function StackedColumns({ columns, head, zone = "" }: { columns: ColumnData[]; head: string; zone?: string }) {
  const buckets = columns;
  const [active, setActive] = useState<number | null>(null);
  const totals = buckets.map((b) => b.pass + b.review + b.fail);
  const { top, ticks } = axis(Math.max(0, ...totals));
  // Show about seven time labels whatever the range.
  const every = Math.max(1, Math.ceil(buckets.length / 7));
  const hovered = active === null ? null : buckets.at(active);

  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-wrap gap-4 text-xs text-muted" aria-label="Legend">
        {VERDICTS.map((v) => (
          <li key={v} className="flex items-center gap-1.5">
            <span aria-hidden className={`h-2.5 w-2.5 ${FILL[v]}`} />
            <VerdictIcon verdict={v} />
            <span className="text-zinc-300">{VERDICT_LABEL[v]}</span>
          </li>
        ))}
      </ul>

      <div className="flex gap-3">
        <div className="relative w-6 shrink-0 text-right text-[11px] tabular-nums text-muted" style={{ height: PLOT_H }} aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: PLOT_H - (t / top) * PLOT_H }}>
              {t}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="relative" style={{ height: PLOT_H }} onPointerLeave={() => setActive(null)}>
            {ticks.map((t) => (
              <div
                key={t}
                aria-hidden
                className={`absolute inset-x-0 h-px ${t === 0 ? "bg-axis" : "bg-grid"}`}
                style={{ top: PLOT_H - (t / top) * PLOT_H }}
              />
            ))}
            <div className="absolute inset-0 flex items-end">
              {buckets.map((b, i) => (
                <Column
                  key={b.key}
                  bucket={b}
                  top={top}
                  active={active === i}
                  name={`${b.name ?? b.label}${zone}`}
                  onActive={() => setActive(i)}
                  onLeave={() => setActive((a) => (a === i ? null : a))}
                />
              ))}
            </div>
            {hovered && active !== null && (
              <Readout bucket={hovered} name={`${hovered.name ?? hovered.label}${zone}`} x={(active + 0.5) / buckets.length} />
            )}
          </div>
          <div className="relative mt-2 h-4 text-[11px] tabular-nums text-muted" aria-hidden>
            {buckets.map((b, i) => {
              const last = i === buckets.length - 1;
              // Every nth label, and always the latest; drop a regular one that would crowd it.
              const show = last || (i % every === 0 && buckets.length - 1 - i >= every);
              return show ? (
                <span
                  key={b.key}
                  className={`absolute whitespace-nowrap ${last ? "-translate-x-full" : "-translate-x-1/2"}`}
                  style={{ left: last ? "100%" : `${((i + 0.5) / buckets.length) * 100}%` }}
                >
                  {b.label}
                </span>
              ) : null;
            })}
          </div>
        </div>
      </div>

      <details className="group text-sm">
        <summary className="cursor-pointer select-none text-muted hover:text-zinc-200">Show these numbers as a table</summary>
        <div className="mt-3 max-h-72 overflow-auto border border-hairline">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="sticky top-0 bg-surface-raised text-muted">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">{head}</th>
                {VERDICTS.map((v) => (
                  <th key={v} scope="col" className="px-3 py-2 text-right font-medium">{VERDICT_LABEL[v]}</th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {buckets.toReversed().map((b) => (
                <tr key={b.key} className="border-t border-hairline">
                  <th scope="row" className="px-3 py-1.5 font-normal text-zinc-300">{b.name ?? b.label}</th>
                  <td className="px-3 py-1.5 text-right">{b.pass}</td>
                  <td className="px-3 py-1.5 text-right">{b.review}</td>
                  <td className="px-3 py-1.5 text-right">{b.fail}</td>
                  <td className="px-3 py-1.5 text-right font-medium">{b.pass + b.review + b.fail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Column({
  bucket,
  top,
  active,
  name,
  onActive,
  onLeave,
}: {
  bucket: ColumnData;
  top: number;
  active: boolean;
  name: string;
  onActive: () => void;
  onLeave: () => void;
}) {
  const total = bucket.pass + bucket.review + bucket.fail;
  // Stacked from the baseline up: pass at the bottom, then review, then fail on top.
  const parts = VERDICTS.filter((v) => bucket[v] > 0);
  return (
    <div
      tabIndex={0}
      role="img"
      aria-label={`${name}: ${total} checks, ${bucket.pass} passed, ${bucket.review} review, ${bucket.fail} failed`}
      onPointerEnter={onActive}
      onFocus={onActive}
      onBlur={onLeave}
      className={`flex h-full min-w-0 flex-1 cursor-default items-end justify-center outline-none focus-visible:ring-2 focus-visible:ring-series-1 ${active ? "bg-white/[0.04]" : ""}`}
    >
      <div
        className={`flex w-full max-w-6 flex-col-reverse gap-[2px] px-[1px] transition-opacity ${active ? "opacity-100" : "opacity-90"}`}
        style={{ height: `${(total / top) * 100}%` }}
      >
        {parts.map((v, i) => (
          <div
            key={v}
            className={`${FILL[v]} min-h-[2px] ${i === parts.length - 1 ? "" : ""} ${active ? "brightness-125" : ""}`}
            style={{ flexGrow: bucket[v], flexBasis: 0 }}
          />
        ))}
      </div>
    </div>
  );
}

function Readout({ bucket, name, x }: { bucket: ColumnData; name: string; x: number }) {
  const total = bucket.pass + bucket.review + bucket.fail;
  return (
    <div
      role="status"
      className="pointer-events-none absolute -top-2 z-10 min-w-36 -translate-x-1/2 -translate-y-full border border-hairline bg-surface-raised/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
      style={{ left: `${Math.min(88, Math.max(12, x * 100))}%` }}
    >
      <p className="mb-1 text-muted">{name}</p>
      {VERDICTS.toReversed().map((v) => (
        <p key={v} className="flex items-center gap-2">
          <span aria-hidden className={`h-0.5 w-3 ${FILL[v]}`} />
          <span className="font-semibold tabular-nums text-white">{bucket[v]}</span>
          <span className="text-muted">{VERDICT_LABEL[v]}</span>
        </p>
      ))}
      <p className="mt-1 border-t border-hairline pt-1 text-muted">
        <span className="font-semibold tabular-nums text-white">{total}</span> checks
      </p>
    </div>
  );
}
