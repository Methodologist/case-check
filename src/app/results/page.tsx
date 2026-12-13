import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { SampleNote } from "@/components/sample-note";
import { ResultThumb } from "@/components/result-thumb";
import { VerdictBadge, VerdictIcon } from "@/components/verdict";
import { compact, KIND_LABEL, percent } from "@/lib/format";
import { FINDING_LABELS } from "@/lib/results/judge";
import { getStore } from "@/lib/results/store";
import { summarize } from "@/lib/results/summary";
import type { CheckKind, CheckResult, Verdict } from "@/lib/results/types";

export const metadata: Metadata = { title: "Line data" };

const KINDS: CheckKind[] = ["case", "layer", "pallet"];
const VERDICTS: Verdict[] = ["pass", "review", "fail"];
const ROWS = 100;

type Search = { kind?: CheckKind; verdict?: Verdict };

function parse(sp: Record<string, string | string[] | undefined>): Search {
  const kind = typeof sp.kind === "string" && (KINDS as string[]).includes(sp.kind) ? (sp.kind as CheckKind) : undefined;
  const verdict =
    typeof sp.verdict === "string" && (VERDICTS as string[]).includes(sp.verdict) ? (sp.verdict as Verdict) : undefined;
  return { kind, verdict };
}

function href(s: Search): string {
  const q = new URLSearchParams();
  if (s.kind) q.set("kind", s.kind);
  if (s.verdict) q.set("verdict", s.verdict);
  const qs = q.toString();
  return qs ? `/results?${qs}` : "/results";
}

export default function ResultsPage({ searchParams }: PageProps<"/results">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Line data</h1>
        <p className="text-zinc-600 dark:text-zinc-400">Every check the camera has made, newest first.</p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading results…</p>}>
        <Results searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Results({ searchParams }: { searchParams: PageProps<"/results">["searchParams"] }) {
  const filter = parse(await searchParams);
  const store = getStore();
  const results = await store.listResults(filter);
  const s = summarize(results);

  return (
    <>
      {store.isSample && <SampleNote />}

      <Filters current={filter} />

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Checks" value={compact(s.total)} />
        <Tile label="Passed" value={percent(s.passRate)} note={`${compact(s.pass)} of ${compact(s.total)}`} />
        <Tile label="Needs review" value={compact(s.review)} />
        <Tile label="Failed" value={compact(s.fail)} />
      </section>

      <ReasonBars reasons={s.byReason} />

      <LatestTable results={results.slice(0, ROWS)} total={results.length} />
    </>
  );
}

function Filters({ current }: { current: Search }) {
  const pill = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${
      active
        ? "border-foreground bg-foreground text-background"
        : "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
    }`;
  return (
    <nav aria-label="Filter results" className="flex flex-wrap items-center gap-2">
      <Link href={href({ ...current, kind: undefined })} className={pill(!current.kind)} aria-current={!current.kind || undefined}>
        All checks
      </Link>
      {KINDS.map((k) => (
        <Link key={k} href={href({ ...current, kind: k })} className={pill(current.kind === k)} aria-current={current.kind === k || undefined}>
          {KIND_LABEL[k]}
        </Link>
      ))}
      <span aria-hidden className="mx-1 h-5 w-px bg-zinc-300 dark:bg-zinc-700" />
      <Link href={href({ ...current, verdict: undefined })} className={pill(!current.verdict)} aria-current={!current.verdict || undefined}>
        Any result
      </Link>
      {VERDICTS.map((v) => (
        <Link key={v} href={href({ ...current, verdict: v })} className={pill(current.verdict === v)} aria-current={current.verdict === v || undefined}>
          {v === "pass" ? "Pass" : v === "review" ? "Review" : "Fail"}
        </Link>
      ))}
    </nav>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="text-sm text-zinc-600 dark:text-zinc-400">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-zinc-500 tabular-nums">{note}</p>}
    </div>
  );
}

/** One series, so one colour and no legend; every count is printed beside its bar. */
function ReasonBars({ reasons }: { reasons: ReturnType<typeof summarize>["byReason"] }) {
  const max = Math.max(1, ...reasons.map((r) => r.count));
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Problems found, by reason</h2>
      {reasons.length === 0 ? (
        <p className="text-zinc-600 dark:text-zinc-400">No problems in these checks.</p>
      ) : (
        <table className="w-full max-w-2xl text-sm">
          <caption className="sr-only">Number of checks with each problem</caption>
          <thead className="sr-only">
            <tr>
              <th scope="col">Reason</th>
              <th scope="col">Checks</th>
            </tr>
          </thead>
          <tbody>
            {reasons.map((r) => (
              <tr key={r.code} className="group" title={`${FINDING_LABELS[r.code]}: ${r.count}`}>
                <th scope="row" className="w-44 py-1 pr-3 text-left font-normal text-zinc-700 dark:text-zinc-300">
                  {FINDING_LABELS[r.code]}
                </th>
                <td className="py-1">
                  <div className="flex items-center gap-2">
                    <div className="h-3 flex-1 border-l border-zinc-400 dark:border-zinc-600">
                      <div
                        className="h-full rounded-r bg-series-1 group-hover:opacity-80"
                        style={{ width: `${(r.count / max) * 100}%` }}
                      />
                    </div>
                    <span className="w-8 text-right tabular-nums">{r.count}</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function where(r: CheckResult): string {
  if (!r.palletId) return "–";
  if (r.kind === "case") return r.placedAt ? `${r.palletId} · layer ${r.placedAt.layer}, slot ${r.placedAt.slot}` : `${r.palletId} · rejected`;
  if (r.kind === "layer") return `${r.palletId} · layer ${r.layer}`;
  return r.palletId;
}

function LatestTable({ results, total }: { results: CheckResult[]; total: number }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Latest checks</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-zinc-600 dark:text-zinc-400">
            <tr className="border-b border-zinc-200 dark:border-zinc-800">
              <th scope="col" className="py-2 pr-4 font-medium">
                <span className="sr-only">Picture</span>
              </th>
              <th scope="col" className="py-2 pr-4 font-medium">Time</th>
              <th scope="col" className="py-2 pr-4 font-medium">Check</th>
              <th scope="col" className="py-2 pr-4 font-medium">Result</th>
              <th scope="col" className="py-2 pr-4 font-medium">Reason</th>
              <th scope="col" className="py-2 font-medium">Where</th>
            </tr>
          </thead>
          <tbody>
            {results.map((r) => (
              <tr key={r.id} className="border-b border-zinc-100 align-top hover:bg-zinc-50 dark:border-zinc-900 dark:hover:bg-zinc-950">
                <td className="py-2 pr-4">
                  <ResultThumb r={r} />
                </td>
                <td className="py-2 pr-4 whitespace-nowrap">
                  <Link href={`/results/${r.id}`} className="underline-offset-2 hover:underline">
                    <LocalTime iso={r.capturedAt} withDate />
                  </Link>
                </td>
                <td className="py-2 pr-4">{KIND_LABEL[r.kind]}</td>
                <td className="py-2 pr-4">
                  <VerdictBadge verdict={r.verdict} size="sm" />
                </td>
                <td className="py-2 pr-4 text-zinc-700 dark:text-zinc-300">
                  {r.findings.length === 0 ? "–" : r.findings.map((f) => FINDING_LABELS[f.code]).join(", ")}
                </td>
                <td className="min-w-56 py-2 text-zinc-600 dark:text-zinc-400">
                  <p className="whitespace-nowrap">{where(r)}</p>
                  {r.findings.length > 0 && (
                    <ul className="mt-1 flex flex-col gap-0.5 text-xs">
                      {r.findings.map((f, i) => (
                        <li key={i} className="flex items-baseline gap-1.5">
                          <VerdictIcon verdict={f.verdict} />
                          {f.detail}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > results.length && (
        <p className="text-sm text-zinc-500">
          Showing the latest {results.length} of {total}. Use the filters above to narrow it down.
        </p>
      )}
    </section>
  );
}
