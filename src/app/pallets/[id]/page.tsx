import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { VerdictBadge } from "@/components/verdict";
import { palletReport } from "@/lib/assistant/tools";
import { getSignedIn } from "@/lib/backend/server";
import { FLOW_LABEL } from "@/lib/checks/pallets";
import { dbSource, isUuid } from "@/lib/records/db-source";

export const metadata: Metadata = { title: "Pallet" };

type Report = NonNullable<Awaited<ReturnType<typeof palletReport>>>;
type Row = Report["otherChecks"][number];

export default function PalletPage({ params }: PageProps<"/pallets/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/pallets" className="text-sm text-zinc-500 underline">
        All pallets
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading the pallet…</p>}>
        <PalletMap params={params} />
      </Suspense>
    </main>
  );
}

async function PalletMap({ params }: { params: PageProps<"/pallets/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href={`/login?next=/pallets/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this pallet.
      </p>
    );
  }
  const report = await palletReport(dbSource(user.db), id);
  if (!report) notFound();
  const { pallet, summary, layers, otherChecks } = report;
  // Breaking down, the incoming pallet comes first and the cases last; building, the other way round.
  const before = otherChecks.filter((c) => (pallet.flow === "breakdown" ? c.kind === "pallet" : c.kind === "case"));
  const after = otherChecks.filter((c) => !before.includes(c));

  return (
    <>
      <header className="flex flex-col gap-2">
        <p className="eyebrow">{FLOW_LABEL[pallet.flow]}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{pallet.label}</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Started <LocalTime iso={pallet.startedAt} withDate />
          {pallet.finishedAt ? (
            <>
              , finished <LocalTime iso={pallet.finishedAt} withDate />
            </>
          ) : (
            ", still in progress"
          )}
          . {summary.total} check{summary.total === 1 ? "" : "s"}: {summary.pass} passed, {summary.review} to review, {summary.fail} failed.{" "}
          <a href={`/api/v1/checks?pallet=${pallet.id}&format=csv&limit=5000`} download className="underline">
            Download as CSV
          </a>
        </p>
      </header>

      {summary.total === 0 && <p className="text-zinc-600 dark:text-zinc-400">No checks saved to this pallet yet.</p>}

      {before.length > 0 && <Stage title={before[0].stage} rows={before} />}

      {layers.map((l) => (
        <section key={l.layer} aria-labelledby={`layer-${l.layer}`} className="flex flex-col gap-3">
          <h2 id={`layer-${l.layer}`} className="text-xl font-semibold tracking-tight">
            Layer {l.layer}
          </h2>
          {l.slotProblems.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm">
              {l.slotProblems.map((p, i) => (
                <li key={i} className={p.verdict === "fail" ? "text-critical" : "text-amber-500"}>
                  Slot {p.slot}: {p.detail}
                </li>
              ))}
            </ul>
          )}
          <CheckGrid rows={l.checks} />
        </section>
      ))}

      {after.length > 0 && <Stage title={after[0].stage} rows={after} />}
    </>
  );
}

function Stage({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold tracking-tight first-letter:uppercase">{title}</h2>
      <CheckGrid rows={rows} />
    </section>
  );
}

function CheckGrid({ rows }: { rows: Row[] }) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={`/checks/${r.id}`} className="panel flex h-full flex-col gap-2 p-3 transition hover:border-white/25">
            {r.picture && (
              // A private photo served by our own route: next/image can't fetch it with the session.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/checks/${r.id}/${r.picture}`}
                alt=""
                loading="lazy"
                className="aspect-[4/3] w-full rounded-md bg-zinc-100 object-cover dark:bg-zinc-900"
              />
            )}
            <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <VerdictBadge verdict={r.verdict} size="sm" />
              <span className="text-zinc-600 first-letter:uppercase dark:text-zinc-400">
                {r.stage} · <LocalTime iso={r.capturedAt} />
              </span>
            </span>
            {r.findings.length > 0 ? (
              <ul className="text-sm text-zinc-700 dark:text-zinc-300">
                {r.findings.slice(0, 3).map((f, i) => (
                  <li key={i}>{f.detail}</li>
                ))}
                {r.findings.length > 3 && <li className="text-zinc-500">and {r.findings.length - 3} more</li>}
              </ul>
            ) : (
              <span className="line-clamp-2 text-sm text-zinc-700 dark:text-zinc-300">{r.summary}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}
