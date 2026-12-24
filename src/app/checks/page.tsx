import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FocusFrame } from "@/components/focus-frame";
import { LocalTime } from "@/components/local-time";
import { VerdictBadge } from "@/components/verdict";
import { withFrom } from "@/lib/back-link";
import { KIND_LABEL } from "@/lib/format";
import { getSignedIn } from "@/lib/backend/server";
import { focusOfCheck } from "@/lib/checks/focus";
import { type CheckRow, LIST_COLUMNS, pictureUrl } from "@/lib/checks/saved";
import type { Verdict } from "@/lib/results/types";

export const metadata: Metadata = { title: "Saved checks" };

const LIMIT = 100;

export default function SavedChecksPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Records</p>
        <h1 className="text-3xl font-semibold tracking-tight">Saved checks</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Real photos saved from the camera page, newest first. Only you can see them.{" "}
          <a href="/api/v1/checks?format=csv&limit=5000" download className="underline">
            Download as CSV
          </a>
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading saved checks…</p>}>
        <SavedList />
      </Suspense>
    </main>
  );
}

type ListRow = Pick<CheckRow, "id" | "captured_at" | "kind" | "layer" | "verdict" | "summary" | "cases_found" | "overlay_key" | "photo_key"> & {
  /** details.layout and the findings: where the cases and problems are, to frame the picture on them. */
  layout: unknown;
  findings: unknown;
};

async function SavedList() {
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/checks" className="underline">
          Sign in
        </Link>{" "}
        to see saved checks.
      </p>
    );
  }
  const { data, error } = await user.db.from("checks").select(`${LIST_COLUMNS}, findings, layout:details->layout`).order("captured_at", { ascending: false }).limit(LIMIT);
  if (error) return <p className="text-red-700 dark:text-red-400">The saved checks couldn&apos;t be loaded ({error.message}).</p>;
  const rows = (data ?? []) as ListRow[];
  if (rows.length === 0) {
    return (
      <p className="text-zinc-600 dark:text-zinc-400">
        None yet. On the{" "}
        <Link href="/capture" className="underline">
          camera page
        </Link>
        , take a photo and press &quot;Save check&quot;.
      </p>
    );
  }
  const count = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  return (
    <>
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label={rows.length === LIMIT ? `Latest ${LIMIT}` : "Saved"} value={rows.length} />
        <Tile label="Passed" value={count("pass")} />
        <Tile label="Needs review" value={count("review")} />
        <Tile label="Failed" value={count("fail")} />
      </section>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id}>
            <Link
              href={withFrom(`/checks/${r.id}`, "/checks")}
              className="panel flex h-full flex-col gap-2 p-3 transition hover:border-white/25"
            >
              {(r.overlay_key || r.photo_key) && (
                <FocusFrame focus={focusOfCheck({ layout: r.layout }, r.findings)} square className="rounded-md bg-zinc-100 dark:bg-zinc-900">
                  {(cls) => (
                    // A private photo served by our own route: next/image can't fetch it with the session.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.overlay_key ? pictureUrl(r.id, "found", r.overlay_key) : pictureUrl(r.id, "photo")} alt="" loading="lazy" className={cls} />
                  )}
                </FocusFrame>
              )}
              <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <VerdictBadge verdict={r.verdict} size="sm" />
                <span className="text-zinc-600 dark:text-zinc-400">
                  {KIND_LABEL[r.kind]}
                  {r.layer ? ` ${r.layer}` : ""} · <LocalTime iso={r.captured_at} withDate />
                </span>
              </span>
              <span className="line-clamp-3 text-sm text-zinc-700 dark:text-zinc-300">{r.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="panel p-4">
      <p className="eyebrow">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
