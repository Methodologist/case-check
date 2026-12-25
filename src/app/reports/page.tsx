import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ReasonBars, VerdictSplit } from "@/components/dashboard/bars";
import { LocalTime } from "@/components/local-time";
import { LineAccuracy, TestAccuracy } from "@/components/reports/accuracy";
import { PalletStrips, ShiftColumns, VerdictBars } from "@/components/reports/shift-charts";
import { withFrom } from "@/lib/back-link";
import { getSignedIn } from "@/lib/backend/server";
import { dbSource } from "@/lib/records/db-source";
import { loadAccuracy, MODEL_TESTS } from "@/lib/reports/accuracy";
import { loadShiftReport } from "@/lib/reports/load";
import { lastHours } from "@/lib/reports/shift";
import { SendReport } from "./send-report";

export const metadata: Metadata = { title: "Shift report" };

const CHOICES = [8, 12, 24] as const;

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Records</p>
        <h1 className="text-3xl font-semibold tracking-tight">Shift report</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          The same report goes by email to everyone with reports on (see{" "}
          <Link href="/settings" className="underline">
            settings
          </Link>
          ).
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Working out the report…</p>}>
        <Report searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/reports">["searchParams"] }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/reports" className="underline">
          Sign in
        </Link>{" "}
        to see reports.
      </p>
    );
  }
  const from = one(sp.from);
  const to = one(sp.to);
  const hours = Number(one(sp.hours) ?? 12);
  const custom = from && to && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to)) && Date.parse(from) < Date.parse(to);
  const safeHours = CHOICES.includes(hours as (typeof CHOICES)[number]) ? hours : 12;
  const window = custom ? { from: new Date(from).toISOString(), to: new Date(to).toISOString() } : lastHours(safeHours);
  const reader = { source: dbSource(user.db), db: user.db, ownerId: null };
  const [r, accuracy] = await Promise.all([loadShiftReport(reader, window), loadAccuracy(reader)]);
  const rate = r.passRate === null ? "n/a" : `${Math.round(r.passRate * 100)}%`;

  return (
    <>
      <nav aria-label="Report window" className="flex flex-wrap items-center gap-2 text-sm">
        {CHOICES.map((h) => (
          <Link
            key={h}
            href={`/reports?hours=${h}`}
            aria-current={!custom && h === safeHours ? "page" : undefined}
            className="border border-hairline px-3 py-1 aria-[current=page]:bg-white/10 font-mono text-xs uppercase tracking-[0.12em]"
          >
            Last {h} hours
          </Link>
        ))}
        <SendReport hours={custom ? null : safeHours} />
      </nav>

      <p className="text-zinc-600 dark:text-zinc-400">
        <LocalTime iso={r.from} withDate /> to <LocalTime iso={r.to} withDate />
      </p>

      <section className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Checks", r.total],
            ["Passed", r.pass],
            ["To review", r.review],
            ["Failed", r.fail],
          ].map(([label, n]) => (
            <div key={label} className="panel p-4">
              <p className="text-sm text-zinc-500">{label}</p>
              <p className={`text-3xl font-semibold proportional-nums ${label === "Failed" && r.fail ? "text-critical" : ""}`}>{n}</p>
            </div>
          ))}
        </div>
        <VerdictSplit counts={{ pass: r.pass, review: r.review, fail: r.fail }} />
      </section>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Pass rate {rate}.
        {r.alerts && ` Alert emails: ${r.alerts.sent} sent, ${r.alerts.grouped} held into a later email, ${r.alerts.failed} not delivered.`}
      </p>

      {r.total === 0 ? (
        <p className="panel p-4 text-zinc-500">No checks in this window, so there is nothing to chart. Pick a longer window above.</p>
      ) : (
        <>
          <Card eyebrow="Over time" title="Through the shift" note={`Checks per ${r.timeline.unit}, by result.`}>
            <ShiftColumns timeline={r.timeline} />
          </Card>

          <div className="grid gap-6 md:grid-cols-2">
            <Card eyebrow="Along the line" title="By stage" note="Checks at each stage of building or breaking down, by result.">
              <VerdictBars head="Stage" rows={r.byStage.map((x) => ({ name: x.stage, pass: x.pass, review: x.review, fail: x.fail }))} />
            </Card>
            <Card eyebrow="On the pallet" title="By layer and side" note="Layer photos by layer and side photos by side, to show where problems sit.">
              {r.byPosition.length ? (
                <VerdictBars head="Layer or side" rows={r.byPosition.map((x) => ({ name: x.position, pass: x.pass, review: x.review, fail: x.fail }))} />
              ) : (
                <p className="text-sm text-zinc-500">No layer or side photos in this window.</p>
              )}
            </Card>
          </div>

          <Card eyebrow="Why" title="Most common reasons" note="What the checks flagged most, counted once per check.">
            {r.topReasons.length ? <ReasonBars reasons={r.topReasons} checks={r.total} /> : <p className="text-sm text-zinc-500">Nothing was flagged.</p>}
          </Card>

          <Card eyebrow="Pallets" title="Each pallet, check by check" note="One square per photo, in the order taken. Open a square to see that check.">
            {r.pallets.length ? <PalletStrips pallets={r.pallets} /> : <p className="text-sm text-zinc-500">No checks on a pallet in this window.</p>}
          </Card>
        </>
      )}
      <Card
        eyebrow="Accuracy"
        title="How often the checks were right"
        note="From your answers under &quot;Was this right?&quot; on each saved check. Every check so far, not only this window."
      >
        <LineAccuracy a={accuracy} />
      </Card>

      <Card eyebrow="Accuracy" title="On test photos" note="What the models scored on photos they never learned from, before they saw your line.">
        <TestAccuracy t={MODEL_TESTS} />
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold tracking-tight">Failures</h2>
        {r.problems.length === 0 ? (
          <p className="text-zinc-500">None.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {r.problems.map((p) => (
              <li key={p.id}>
                <Link href={withFrom(`/checks/${p.id}`, "/reports")} className="underline">
                  <LocalTime iso={p.capturedAt} />
                </Link>{" "}
                {p.stage}
                {p.pallet && `, ${p.pallet}`}
                {p.layer !== null && ` layer ${p.layer}`}: {p.reason}
              </li>
            ))}
            {r.moreProblems > 0 && <li className="text-zinc-500">and {r.moreProblems} more</li>}
          </ul>
        )}
      </section>
    </>
  );
}

function Card({ eyebrow, title, note, children }: { eyebrow: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <section className="panel flex min-w-0 flex-col gap-4 p-5">
      <header className="flex flex-col gap-1">
        <p className="eyebrow">{eyebrow}</p>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-zinc-500">{note}</p>
      </header>
      {children}
    </section>
  );
}
