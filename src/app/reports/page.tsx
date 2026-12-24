import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { withFrom } from "@/lib/back-link";
import { getSignedIn } from "@/lib/backend/server";
import { dbSource } from "@/lib/records/db-source";
import { loadShiftReport } from "@/lib/reports/load";
import { lastHours } from "@/lib/reports/shift";
import { SendReport } from "./send-report";

export const metadata: Metadata = { title: "Shift report" };

const CHOICES = [8, 12, 24] as const;

export default function ReportsPage({ searchParams }: PageProps<"/reports">) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8">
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
  const r = await loadShiftReport({ source: dbSource(user.db), db: user.db, ownerId: null }, window);
  const rate = r.passRate === null ? "n/a" : `${Math.round(r.passRate * 100)}%`;

  return (
    <>
      <nav aria-label="Report window" className="flex flex-wrap items-center gap-2 text-sm">
        {CHOICES.map((h) => (
          <Link
            key={h}
            href={`/reports?hours=${h}`}
            aria-current={!custom && h === safeHours ? "page" : undefined}
            className="rounded-full border border-hairline px-3 py-1 aria-[current=page]:bg-white/10"
          >
            Last {h} hours
          </Link>
        ))}
        <SendReport hours={custom ? null : safeHours} />
      </nav>

      <p className="text-zinc-600 dark:text-zinc-400">
        <LocalTime iso={r.from} withDate /> to <LocalTime iso={r.to} withDate />
      </p>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Checks", r.total],
          ["Passed", r.pass],
          ["To review", r.review],
          ["Failed", r.fail],
        ].map(([label, n]) => (
          <div key={label} className="panel p-4">
            <p className="text-sm text-zinc-500">{label}</p>
            <p className={`text-3xl font-semibold tabular-nums ${label === "Failed" && r.fail ? "text-critical" : ""}`}>{n}</p>
          </div>
        ))}
      </section>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Pass rate {rate}.
        {r.alerts && ` Alert emails: ${r.alerts.sent} sent, ${r.alerts.grouped} held into a later email, ${r.alerts.failed} not delivered.`}
      </p>

      <Table
        title="By stage"
        head={["Stage", "Checks", "Failed", "To review"]}
        rows={r.byStage.map((s) => [<span key="s" className="first-letter:uppercase">{s.stage}</span>, s.checks, s.fail, s.review])}
      />
      <Table title="Most common reasons" head={["Reason", "Checks"]} rows={r.topReasons.map((t) => [t.label, t.count])} />
      <Table
        title="Pallets"
        head={["Pallet", "Flow", "Checks", "Failed", "To review"]}
        rows={r.pallets.map((p) => [
          <Link key="l" href={`/pallets/${p.id}`} className="underline">
            {p.label}
          </Link>,
          `${p.flow === "build" ? "Built" : "Broken down"}${p.finished ? ", finished" : ""}`,
          p.checks,
          p.fail,
          p.review,
        ])}
      />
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

function Table({ title, head, rows }: { title: string; head: string[]; rows: React.ReactNode[][] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-zinc-500">None.</p>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-500">
              <tr>
                {head.map((h, i) => (
                  <th key={h} className={`p-3 font-medium ${i ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-hairline">
                  {row.map((cell, j) => (
                    <td key={j} className={`p-3 ${j ? "text-right tabular-nums" : ""}`}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
