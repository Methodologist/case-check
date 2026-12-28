/**
 * A saved check's own page: its photo and what was found, the result, and the codes read. Shared by the owner's
 * check page and the read-only demo, which leaves out the owner's answers, Re-check notes and Delete.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeList } from "@/components/code-list";
import { LocalTime } from "@/components/local-time";
import { CheckBadge, VerdictBadge } from "@/components/verdict";
import { KIND_LABEL } from "@/lib/format";
import { palletReport } from "@/lib/assistant/tools";
import type { Viewer } from "@/lib/backend/viewer";
import { backFrom, withFrom, type BackLink } from "@/lib/back-link";
import { casesWithoutCode, codesOf, unreadOf } from "@/lib/checks/codes";
import { readLayout } from "@/lib/records/stack";
import { focusOfCheck } from "@/lib/checks/focus";
import { pictureUrl } from "@/lib/checks/saved";
import { isDemoPath } from "@/lib/demo-paths";
import { inPageOrder, neighbours } from "@/lib/records/photo-order";
import { FACE_LABEL, type Face } from "@/lib/records/verification";
import { FINDING_LABELS } from "@/lib/results/judge";
import type { Verdict } from "@/lib/results/types";
import { deleteCheck } from "./[id]/actions";
import { FramedPicture } from "./framed-picture";
import { ConfirmParts } from "./[id]/confirm-parts";
import { type Step, StepArrows } from "./step-arrows";

type PalletReport = NonNullable<Awaited<ReturnType<typeof palletReport>>>;

/** A side's name that can't be read as a direction: "Back side", not "Back" (next to an arrow, that means "go back"). */
const sideName = (face: Face) => (FACE_LABEL[face].endsWith("side") ? FACE_LABEL[face] : `${FACE_LABEL[face]} side`);
const isFace = (v: unknown): v is Face => typeof v === "string" && Object.hasOwn(FACE_LABEL, v);

/** The pallet's photos before and after this one, in its page's order, as links that keep the way back. */
function stepsAround(report: PalletReport | null, id: string, link: Viewer["link"], from: string) {
  if (!report) return null;
  const seq = inPageOrder(report).filter((c) => c.picture);
  const at = neighbours(seq, id);
  if (!at || at.total < 2) return null;
  const step = (c: (typeof seq)[number] | null): Step | null =>
    c && {
      href: withFrom(link(`/checks/${c.id}`), from),
      label: c.kind === "layer" && c.layer !== null ? `Layer ${c.layer}` : c.face ? sideName(c.face) : c.stage.charAt(0).toUpperCase() + c.stage.slice(1),
    };
  return { prev: step(at.prev), next: step(at.next), at: at.index + 1, total: at.total };
}

/** A saved check's own result, if it was saved with one (checks saved before the damage check have none). */
function checkVerdict(checks: unknown, name: string): Verdict | null | undefined {
  if (!checks || typeof checks !== "object" || !(name in checks)) return undefined;
  const v = (checks as Record<string, unknown>)[name];
  return v === "pass" || v === "review" || v === "fail" ? v : null;
}

/**
 * Back to the page the check was opened from (a pallet, a session, the saved checks...), and to the check's
 * own pallet when that is somewhere else.
 */
function BackLinks({ back, pallet, link }: { back: BackLink; pallet: { id: string; label: string } | null; link: Viewer["link"] }) {
  const mine = pallet && link(`/pallets/${pallet.id}`);
  const own = pallet && mine && !back.href.startsWith(mine) ? pallet : null;
  return (
    <nav aria-label="Back" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-zinc-600 dark:text-zinc-400">
      <Link href={back.href} className="underline">
        ← {back.label === "Pallet" && pallet && back.href === mine ? `Pallet ${pallet.label}` : back.label}
      </Link>
      {own && (
        <Link href={link(`/pallets/${own.id}`)} className="underline">
          Its pallet: {own.label}
        </Link>
      )}
    </nav>
  );
}

export async function CheckView({ viewer, id, from }: { viewer: Viewer; id: string; from: unknown }) {
  const { demo, link } = viewer;
  // The demo's back links stay in the demo; the owner's stay out of it.
  const asked = backFrom(from);
  const back = (asked && isDemoPath(asked.href) === demo ? asked : null) ?? (demo ? { href: link("/pallets"), label: "Pallets" } : { href: "/checks", label: "Saved checks" });
  const r = await viewer.checkRow(id);
  if (!r) notFound();
  const [pallet, next, report] = await Promise.all([
    r.pallet_id ? viewer.palletLabel(r.pallet_id) : Promise.resolve(null),
    viewer.nextToConfirm(r.id),
    r.pallet_id ? palletReport(viewer.source, r.pallet_id) : Promise.resolve(null),
  ]);
  const steps = stepsAround(report, r.id, link, back.href);
  const d = r.details as Record<string, unknown>;
  const notes = [d.note, d.orientationNote, d.damageNote].filter((n): n is string => typeof n === "string" && n.length > 0);
  const size = d.measurement as { lengthMm: number; widthMm: number; resolutionMm: number } | null | undefined;
  const markers = Array.isArray(d.markers) ? (d.markers as number[]) : [];
  const caption = "text-xs font-medium uppercase tracking-wide text-zinc-500";
  // Both pictures are shown framed on the cases and what was marked; a tap shows the same framing larger.
  const focus = focusOfCheck(d, r.findings);
  const frame = "bg-zinc-100 dark:bg-zinc-900";
  const alignment = checkVerdict(d.checks, "alignment");
  const damage = checkVerdict(d.checks, "damage");
  const again = (Array.isArray(d.rechecks) ? d.rechecks.at(-1) : null) as { at: string; drawn: boolean; both?: boolean; alignment?: boolean; was: { verdict: Verdict } } | null;

  return (
    <>
      <BackLinks back={back} pallet={pallet} link={link} />
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {KIND_LABEL[r.kind]} check{r.layer ? `, layer ${r.layer}` : r.kind === "pallet" && isFace(d.side) ? `, ${sideName(d.side).toLowerCase()}` : ""}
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

      {steps && <StepArrows {...steps} />}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {r.photo_key && (
          <figure className="flex flex-col gap-1">
            <figcaption className={caption}>Photo</figcaption>
            <FramedPicture src={link(`/api/checks/${r.id}/photo`)} alt="The photo as taken" focus={focus} frameClass={frame} />
          </figure>
        )}
        {r.overlay_key && (
          <figure className="flex flex-col gap-1">
            <figcaption className={caption}>What it found</figcaption>
            <FramedPicture src={link(pictureUrl(r.id, "found", r.overlay_key))} alt={`What the checks found: ${r.summary}`} focus={focus} frameClass={frame} />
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
            {!again.drawn && ` The picture of what was found is still the first check's${demo ? "." : ": press Re-check to draw it anew."}`}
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
              ? `This photo was saved before barcodes and QR codes were read${r.pallet_id && !demo ? ": Re-check on its pallet reads them" : ""}.`
              : null
        }
      />

      {!demo && (
        <>
          <ConfirmParts id={r.id} verdict={r.verdict} checks={d.checks} confirmed={r.confirmed} next={next} />

          <form action={deleteCheck.bind(null, r.id)}>
            <button type="submit" className="border border-red-300 px-3 py-1.5 text-sm text-red-700 dark:border-red-800 dark:text-red-400">
              Delete this check and its photos
            </button>
          </form>
        </>
      )}
    </>
  );
}
