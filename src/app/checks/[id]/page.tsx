import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { CheckBadge, VerdictBadge } from "@/components/verdict";
import { KIND_LABEL } from "@/lib/format";
import { getSignedIn } from "@/lib/backend/server";
import type { CheckRow } from "@/lib/checks/saved";
import { FINDING_LABELS } from "@/lib/results/judge";
import type { Verdict } from "@/lib/results/types";
import { deleteCheck } from "./actions";

export const metadata: Metadata = { title: "Saved check" };

/** A saved check's own result, if it was saved with one (checks saved before the damage check have none). */
function checkVerdict(checks: unknown, name: string): Verdict | null | undefined {
  if (!checks || typeof checks !== "object" || !(name in checks)) return undefined;
  const v = (checks as Record<string, unknown>)[name];
  return v === "pass" || v === "review" || v === "fail" ? v : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function SavedCheckPage({ params }: PageProps<"/checks/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/checks" className="text-sm text-zinc-600 underline dark:text-zinc-400">
        ← Saved checks
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Detail params={params} />
      </Suspense>
    </main>
  );
}

async function Detail({ params }: { params: PageProps<"/checks/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href={`/login?next=/checks/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this check.
      </p>
    );
  }
  const { data } = await user.db.from("checks").select("*").eq("id", id).maybeSingle();
  const r = data as CheckRow | null;
  if (!r) notFound();
  const d = r.details as Record<string, unknown>;
  const notes = [d.note, d.orientationNote, d.damageNote].filter((n): n is string => typeof n === "string" && n.length > 0);
  const size = d.measurement as { lengthMm: number; widthMm: number; resolutionMm: number } | null | undefined;
  const markers = Array.isArray(d.markers) ? (d.markers as number[]) : [];
  const caption = "text-xs font-medium uppercase tracking-wide text-zinc-500";
  const alignment = checkVerdict(d.checks, "alignment");
  const damage = checkVerdict(d.checks, "damage");

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {KIND_LABEL[r.kind]} check{r.layer ? `, layer ${r.layer}` : ""}
        </h1>
        <p className="flex flex-wrap items-center gap-3 text-zinc-600 dark:text-zinc-400">
          <VerdictBadge verdict={r.verdict} />
          <span>
            Taken <LocalTime iso={r.captured_at} withDate />
          </span>
          <span>
            {r.cases_found} case{r.cases_found === 1 ? "" : "s"} found
          </span>
        </p>
      </header>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {r.photo_key && (
          <figure className="flex flex-col gap-1">
            <figcaption className={caption}>Photo</figcaption>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/checks/${r.id}/photo`} alt="The photo as taken" className="w-full rounded-md bg-zinc-100 dark:bg-zinc-900" />
          </figure>
        )}
        {r.overlay_key && (
          <figure className="flex flex-col gap-1">
            <figcaption className={caption}>What it found</figcaption>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/checks/${r.id}/found`}
              alt={`What the checks found: ${r.summary}`}
              className="w-full rounded-md bg-zinc-100 dark:bg-zinc-900"
            />
          </figure>
        )}
      </div>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Result</h2>
        {(alignment !== undefined || damage !== undefined) && (
          <p className="flex flex-wrap gap-2" aria-label="Checks">
            {alignment !== undefined && <CheckBadge name="Alignment" verdict={alignment} />}
            {damage !== undefined && <CheckBadge name="Damage" verdict={damage} />}
          </p>
        )}
        <p>{r.summary}</p>
        {r.findings.length > 0 && (
          <ul className="ml-5 list-disc text-sm">
            {r.findings.map((f, i) => (
              <li key={i} className={f.verdict === "fail" ? "text-red-700 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}>
                <span className="font-medium">{FINDING_LABELS[f.code]}:</span> {f.detail}
              </li>
            ))}
          </ul>
        )}
        {notes.map((n, i) => (
          <p key={i} className="text-sm text-amber-700 dark:text-amber-400">
            {n}
          </p>
        ))}
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm text-zinc-700 dark:text-zinc-300">
          {size && (
            <>
              <dt className="text-zinc-500">Measured case</dt>
              <dd>
                {Math.round(size.lengthMm)} × {Math.round(size.widthMm)} mm (±{Math.max(1, Math.round(size.resolutionMm))} mm)
              </dd>
            </>
          )}
          <dt className="text-zinc-500">Markers</dt>
          <dd>{markers.length ? markers.map((m) => `#${m}`).join(", ") : "none found"}</dd>
          {typeof d.sharpness === "number" && (
            <>
              <dt className="text-zinc-500">Sharpness</dt>
              <dd>{Math.round(d.sharpness)}</dd>
            </>
          )}
          {typeof d.modelMs === "number" && (
            <>
              <dt className="text-zinc-500">Check time on the phone</dt>
              <dd>{(d.modelMs / 1000).toFixed(1)} s</dd>
            </>
          )}
        </dl>
      </section>

      <form action={deleteCheck.bind(null, r.id)}>
        <button type="submit" className="rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-400">
          Delete this check and its photos
        </button>
      </form>
    </>
  );
}
