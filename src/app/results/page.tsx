import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { DashboardHeader, DashboardView } from "@/components/dashboard/view";
import { backendEnv, getSignedIn } from "@/lib/backend/server";
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_LIMIT,
  type DashboardRow,
  parseRange,
  rangeStart,
  summarizeChecks,
} from "@/lib/dashboard/stats";

export const metadata: Metadata = { title: "Dashboard" };

/** The dashboard: only real checks saved from the camera, read as the signed-in user. */
export default function DashboardPage({ searchParams }: PageProps<"/results">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<DashboardHeader />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Dashboard({ searchParams }: { searchParams: PageProps<"/results">["searchParams"] }) {
  const range = parseRange((await searchParams).range);
  const user = await getSignedIn();
  if (!user) return <Locked configured={backendEnv() !== null} />;

  const now = new Date();
  const { data, error } = await user.db
    .from("checks")
    .select(DASHBOARD_COLUMNS)
    .gte("captured_at", rangeStart(range, now))
    .lte("captured_at", now.toISOString())
    .order("captured_at", { ascending: false })
    .limit(DASHBOARD_ROW_LIMIT);
  if (error) {
    return (
      <>
        <DashboardHeader range={range} />
        <p className="panel p-5 text-critical">The checks couldn&apos;t be loaded ({error.message}). Try again in a moment.</p>
      </>
    );
  }
  const rows = (data ?? []) as unknown as DashboardRow[];
  return (
    <DashboardView
      range={range}
      nowIso={now.toISOString()}
      rows={rows}
      summary={summarizeChecks(rows)}
      truncated={rows.length === DASHBOARD_ROW_LIMIT}
    />
  );
}

function Locked({ configured }: { configured: boolean }) {
  return (
    <>
      <DashboardHeader />
      <section className="panel relative flex flex-col items-start gap-4 overflow-hidden p-8">
        <div aria-hidden className="absolute -right-24 -top-24 size-64 rounded-full bg-series-1/20 blur-3xl" />
        <p className="eyebrow">Private</p>
        <p className="max-w-xl text-lg text-zinc-200">
          {configured
            ? "The dashboard shows real checks saved from the camera, and only to the account that saved them. Sign in to see yours."
            : "The dashboard reads saved checks from the backend, which isn't connected on this server."}
        </p>
        <div className="flex flex-wrap gap-3">
          {configured && (
            <Link href="/login?next=/results" className="bg-white px-4 py-2 font-medium text-zinc-950 hover:bg-zinc-200 font-mono text-xs uppercase tracking-[0.12em]">
              Sign in
            </Link>
          )}
          <Link href="/capture" className="border border-hairline px-4 py-2 text-zinc-200 hover:bg-white/5 font-mono text-xs uppercase tracking-[0.12em]">
            Try the camera, no sign-in needed
          </Link>
          <Link href="/how-it-works" className="border border-hairline px-4 py-2 text-zinc-200 hover:bg-white/5 font-mono text-xs uppercase tracking-[0.12em]">
            How it works
          </Link>
        </div>
      </section>
    </>
  );
}
