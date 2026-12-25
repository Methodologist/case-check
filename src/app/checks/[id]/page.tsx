import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CodeList } from "@/components/code-list";
import { FocusFrame } from "@/components/focus-frame";
import { LocalTime } from "@/components/local-time";
import { CheckBadge, VerdictBadge } from "@/components/verdict";
import { KIND_LABEL } from "@/lib/format";
import { getSignedIn } from "@/lib/backend/server";
import { backFrom, type BackLink } from "@/lib/back-link";
import { casesWithoutCode, codesOf, unreadOf } from "@/lib/checks/codes";
import { readLayout } from "@/lib/records/stack";
import { focusOfCheck } from "@/lib/checks/focus";
import { type CheckRow, pictureUrl } from "@/lib/checks/saved";
import { FINDING_LABELS } from "@/lib/results/judge";
import type { Verdict } from "@/lib/results/types";
import { deleteCheck } from "./actions";
import { ConfirmParts } from "./confirm-parts";

export const metadata: Metadata = { title: "Saved check" };

/** A saved check's own result, if it was saved with one (checks saved before the damage check have none). */
function checkVerdict(checks: unknown, name: string): Verdict | null | undefined {
  if (!checks || typeof checks !== "object" || !(name in checks)) return undefined;
  const v = (checks as Record<string, unknown>)[name];
  return v === "pass" || v === "review" || v === "fail" ? v : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function SavedCheckPage({ params, searchParams }: PageProps<"/checks/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * Back to the page the check was opened from (a pallet, a session, the saved checks...), and to the check's
 * own pallet when that is somewhere else.
 */
function BackLinks({ back, pallet }: { back: BackLink; pallet: { id: string; label: string } | null }) {
  const own = pallet && !back.href.startsWith(`/pallets/${pallet.id}`) ? pallet : null;
  return (
    <nav aria-label="Back" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
      <Link href={back.href} className="underline">
        ← {back.label === "Pallet" && pallet && back.href === `/pallets/${pallet.id}` ? `Pallet ${pallet.label}` : back.label}
      </Link>
      {own && (
        <Link href={`/pallets/${own.id}`} className="underline">
          Its pallet: {own.label}
        </Link>
      )}
    </nav>
  );
}

async function Detail({ params, searchParams }: Pick<PageProps<"/checks/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const back = backFrom((await searchParams).from) ?? { href: "/checks", label: "Saved checks" };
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
  const [{ data: pallet }, { data: todo }] = await Promise.all([
    r.pallet_id ? user.db.from("pallets").select("id, label").eq("id", r.pallet_id).maybeSingle() : Promise.resolve({ data: null }),
    user.db.from("checks").select("id").is("confirmed", null).neq("id", r.id).order("captured_at", { ascending: false }).limit(1),
  ]);
  const next = ((todo ?? []) as { id: string }[])[0]?.id ?? null;
  const d = r.details as Record<string, unknown>;
  const notes = [d.note, d.orientationNote, d.damageNote].filter((n): n is string => typeof n === "string" && n.length > 0);
  const size = d.measurement as { lengthMm: number; widthMm: number; resolutionMm: number } | null | undefined;
  const markers = Array.isArray(d.markers) ? (d.markers as number[]) : [];
  const caption = "text-xs font-medium uppercase tracking-wide text-zinc-500";
  // Both pictures are shown framed on the cases and what was marked; each link opens the whole picture.
  const focus = focusOfCheck(d, r.findings);
  const frame = "bg-zinc-100 dark:bg-zinc-900";
  const whole = focus ? "Open the whole picture" : undefined;
  const alignment = checkVerdict(d.checks, "alignment");
  const damage = checkVerdict(d.checks, "damage");
  const again = (Array.isArray(d.rechecks) ? d.rechecks.at(-1) : null) as { at: string; drawn: boolean; both?: boolean; alignment?: boolean; was: { verdict: Verdict } } | null;

  return (
    <>
      <BackLinks back={back} pallet={pallet as { id: string; label: string } | null} />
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
            <a href={`/api/checks/${r.id}/photo`} target="_blank" rel="noopener" title={whole}>
              <FocusFrame focus={focus} className={frame}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {(cls) => <img src={`/api/checks/${r.id}/photo`} alt="The photo as taken" className={cls} />}
              </FocusFrame>
            </a>
          </figure>
        )}
        {r.overlay_key && (
          <figure className="flex flex-col gap-1">
            <figcaption className={caption}>What it found</figcaption>
            <a href={pictureUrl(r.id, "found", r.overlay_key)} target="_blank" rel="noopener" title={whole}>
              <FocusFrame focus={focus} className={frame}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {(cls) => <img src={pictureUrl(r.id, "found", r.overlay_key)} alt={`What the checks found: ${r.summary}`} className={cls} />}
              </FocusFrame>
            </a>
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
        {again && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {again.both ? "Alignment and damage checked again" : "Damage checked again"} <LocalTime iso={again.at} withDate />. The result before was{" "}
            {again.was.verdict}.
            {!again.drawn && " The picture of what was found is still the first check's: press Re-check to draw it anew."}
            {again.drawn && again.alignment === false && " The picture shows the cases and the new damage result; the alignment result is in the text."}
          </p>
        )}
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

      <CodeList
        codes={codesOf(d)}
        unread={unreadOf(d).map((u) => u.case ?? "a spot not on any case")}
        missing={casesWithoutCode(
          (readLayout(d)?.cases ?? []).map((c, i) => c.name ?? String(i + 1)),
          codesOf(d) ?? [],
          unreadOf(d),
        )}
        note={
          typeof d.codesNote === "string"
            ? d.codesNote
            : codesOf(d) === null
              ? `This photo was saved before barcodes and QR codes were read${r.pallet_id ? ": Re-check on its pallet reads them" : ""}.`
              : null
        }
      />

      <ConfirmParts id={r.id} verdict={r.verdict} checks={d.checks} confirmed={r.confirmed} next={next} />

      <form action={deleteCheck.bind(null, r.id)}>
        <button type="submit" className="border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-400">
          Delete this check and its photos
        </button>
      </form>
    </>
  );
}
