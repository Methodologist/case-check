import Link from "next/link";
import type { ReactNode } from "react";
import { FocusFrame } from "@/components/focus-frame";
import { LocalTime } from "@/components/local-time";
import { VERDICT_LABEL, VerdictBadge } from "@/components/verdict";
import { AutoRefresh } from "./auto-refresh";
import { ReasonBars, VerdictSplit } from "./bars";
import { VerdictColumns } from "./verdict-columns";
import { withFrom } from "@/lib/back-link";
import { focusOfCheck } from "@/lib/checks/focus";
import { pictureUrl } from "@/lib/checks/saved";
import { type DashboardRow, type DashboardSummary, RANGES, type RangeKey } from "@/lib/dashboard/stats";
import type { CheckKind } from "@/lib/results/types";

const KIND_NAME: Record<CheckKind, string> = { case: "Single case", layer: "Layer from above", pallet: "Stack sides" };
const FEED = 6;

export interface DashboardData {
  range: RangeKey;
  nowIso: string;
  rows: DashboardRow[];
  summary: DashboardSummary;
  /** True when the range held more checks than one view reads. */
  truncated: boolean;
  /** Where a check's picture comes from; the private photo route by default. */
  photoUrl?: (row: DashboardRow) => string;
}

export function Panel({ title, note, className = "", children }: { title: string; note?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`panel flex flex-col gap-4 p-5 ${className}`} aria-label={title}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="eyebrow">{title}</h2>
        {note && <p className="text-xs text-muted">{note}</p>}
      </header>
      {children}
    </section>
  );
}

export function DashboardHeader({ range, children }: { range?: RangeKey; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-2">
        <p className="eyebrow">Inspection dashboard</p>
        <h1 className="bg-gradient-to-r from-white via-white to-zinc-400 bg-clip-text text-3xl font-semibold tracking-tight text-transparent sm:text-4xl">
          Line quality
        </h1>
        <p className="text-sm text-muted">
          Real checks saved from the camera{range ? `, last ${RANGES[range].label}` : ""}. Only you can see them.
        </p>
      </div>
      {children}
    </header>
  );
}

function RangeControl({ range }: { range: RangeKey }) {
  return (
    <nav aria-label="Time range" className="inline-flex self-start rounded-full border border-hairline bg-surface/60 p-1 text-sm">
      {(Object.keys(RANGES) as RangeKey[]).map((k) => (
        <Link
          key={k}
          href={k === "7d" ? "/results" : `/results?range=${k}`}
          aria-current={k === range ? "page" : undefined}
          className={`rounded-full px-3 py-1 ${k === range ? "bg-white text-zinc-950 shadow" : "text-zinc-300 hover:text-white"}`}
        >
          {RANGES[k].label}
        </Link>
      ))}
    </nav>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="panel flex flex-col justify-between gap-3 p-5">
      <p className="eyebrow">{label}</p>
      <div>
        <p className="text-3xl font-semibold tracking-tight">{value}</p>
        {note && <p className="mt-1 text-xs text-muted">{note}</p>}
      </div>
    </div>
  );
}

const fmt = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

export function DashboardView({ range, nowIso, rows, summary: s, truncated, photoUrl }: DashboardData) {
  const picture = photoUrl ?? ((r: DashboardRow) => (r.overlay_key ? pictureUrl(r.id, "found", r.overlay_key) : pictureUrl(r.id, "photo")));
  const problems = s.review + s.fail;
  return (
    <>
      <DashboardHeader range={range}>
        <AutoRefresh renderedAt={nowIso} />
      </DashboardHeader>
      <RangeControl range={range} />

      {s.total === 0 ? (
        <section className="panel flex flex-col items-start gap-4 p-8">
          <p className="eyebrow">No checks yet</p>
          <p className="max-w-lg text-lg text-zinc-200">
            Nothing was saved in the last {RANGES[range].label}. Take a photo on the camera page and press Save check; it shows up here
            within seconds.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/capture" className="rounded-full bg-white px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-zinc-200">
              Open the camera
            </Link>
            {range !== "90d" && (
              <Link href="/results?range=90d" className="rounded-full border border-hairline px-4 py-2 text-sm text-zinc-200 hover:bg-white/5">
                Look back 90 days
              </Link>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <section className="panel relative flex flex-col gap-5 overflow-hidden p-6" aria-label="Pass rate">
              <div aria-hidden className="absolute -right-16 -top-16 size-48 rounded-full bg-good/20 blur-3xl" />
              <p className="eyebrow">Pass rate</p>
              <div>
                <p className="text-6xl font-semibold tracking-tight sm:text-7xl">
                  {Math.round((s.passRate ?? 0) * 100)}
                  <span className="text-3xl text-muted sm:text-4xl">%</span>
                </p>
                <p className="mt-2 text-sm text-muted">
                  {s.pass} of {s.total} checks passed outright
                </p>
              </div>
              <VerdictSplit counts={{ pass: s.pass, review: s.review, fail: s.fail }} />
            </section>

            <div className="grid grid-cols-2 gap-4 lg:col-span-2">
              <Stat label="Checks" value={fmt(s.total)} note={truncated ? `latest ${fmt(rows.length)} shown` : `in the last ${RANGES[range].label}`} />
              <Stat label="Cases inspected" value={fmt(s.casesInspected)} note="found by the model, all checks" />
              <Stat
                label="Need a person"
                value={fmt(problems)}
                note={`${s.fail} ${VERDICT_LABEL.fail.toLowerCase()}, ${s.review} ${VERDICT_LABEL.review.toLowerCase()}`}
              />
              <Stat
                label="On-device time"
                value={s.medianModelMs === null ? "–" : `${Math.round(s.medianModelMs)} ms`}
                note="median per photo, no server"
              />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title={`Checks per ${RANGES[range].unit}`} note="by result" className="lg:col-span-2">
              <VerdictColumns rows={rows.map((r) => ({ captured_at: r.captured_at, verdict: r.verdict }))} range={range} nowIso={nowIso} />
            </Panel>
            <div className="flex flex-col gap-4">
            <Panel title="Pass rate by check type">
              <ul className="flex flex-col gap-4">
                {s.byKind.map((k) => (
                  <li key={k.kind} className="flex flex-col gap-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="text-zinc-200">{KIND_NAME[k.kind]}</span>
                      <span className="tabular-nums">
                        <span className="font-semibold">{Math.round(k.passRate * 100)}%</span>{" "}
                        <span className="text-xs text-muted">of {k.total}</span>
                      </span>
                    </div>
                    <div
                      className="h-2 rounded-full bg-series-1/20"
                      role="meter"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(k.passRate * 100)}
                      aria-label={`${KIND_NAME[k.kind]} pass rate`}
                    >
                      <div className="h-full rounded-full bg-series-1" style={{ width: `${k.passRate * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Problems found" note="checks with each problem" className="flex-1">
              {s.reasons.length === 0 ? (
                <p className="text-sm text-muted">No problems in these checks.</p>
              ) : (
                <ReasonBars reasons={s.reasons} checks={s.total} />
              )}
            </Panel>
            </div>
          </div>

          <Panel
            title="Latest checks"
            note={
              <Link href="/checks" className="text-zinc-300 hover:text-white">
                All saved checks →
              </Link>
            }
          >
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {rows.slice(0, FEED).map((r) => (
                  <li key={r.id}>
                    <Link
                      href={withFrom(`/checks/${r.id}`, "/dashboard")}
                      className="group flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-surface-raised/60 transition hover:border-white/25"
                    >
                      <div className="relative aspect-square overflow-hidden bg-black/40">
                        {(r.overlay_key || r.photo_key) && (
                          <FocusFrame focus={focusOfCheck({ layout: r.layout }, r.findings)} square className="transition duration-500 group-hover:scale-[1.03]">
                            {(cls) => (
                              // A private photo from our own route: next/image can't fetch it with the session.
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={picture(r)} alt="" loading="lazy" className={cls} />
                            )}
                          </FocusFrame>
                        )}
                        <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-1 text-xs backdrop-blur">
                          <VerdictBadge verdict={r.verdict} size="sm" />
                        </span>
                      </div>
                      <div className="flex flex-col gap-1 p-3">
                        <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted">
                          <span className="font-medium text-zinc-300">
                            {KIND_NAME[r.kind]}
                            {r.layer ? ` ${r.layer}` : ""} · {r.cases_found} cases
                          </span>
                          <span className="whitespace-nowrap">
                            <LocalTime iso={r.captured_at} withDate />
                          </span>
                        </p>
                        <p className="line-clamp-2 text-sm text-zinc-300">{r.summary}</p>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
          </Panel>
        </>
      )}
    </>
  );
}
