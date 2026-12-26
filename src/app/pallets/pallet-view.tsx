/**
 * One pallet: its guided steps, the pallet in 3D, its layers and other photos, and the codes read on it. Shared by
 * the owner's pallet page and the read-only demo, which shows the same with nothing to change (no archive or
 * delete, no Re-check, no case size editor, no CSV).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { CodeList } from "@/components/code-list";
import { FocusFrame } from "@/components/focus-frame";
import { LocalTime } from "@/components/local-time";
import { VerdictBadge, VerdictIcon } from "@/components/verdict";
import { palletReport } from "@/lib/assistant/tools";
import type { Viewer } from "@/lib/backend/viewer";
import { withFrom } from "@/lib/back-link";
import { codesAcross, type CodeSource } from "@/lib/checks/codes";
import { type Focus, focusOfCheck } from "@/lib/checks/focus";
import { caseSizeLabel, FLOW_LABEL, palletBase, sessionKey, sessionsOf } from "@/lib/checks/pallets";
import { photosToRecheck } from "@/lib/checks/recheck";
import { isUuid } from "@/lib/records/db-source";
import { buildStack } from "@/lib/records/stack";
import { palletScene } from "@/lib/records/stack-scene";
import { FACE_LABEL, RESULT_LABEL, verification, type Verification } from "@/lib/records/verification";
import { Stack3D } from "@/components/stack-3d";
import { CaseSizeEditor } from "./case-size-editor";
import { RecheckButton } from "./recheck-button";
import { RecheckMark } from "./recheck-mark";
import { PalletActions } from "./[id]/pallet-actions";

type Report = NonNullable<Awaited<ReturnType<typeof palletReport>>>;
type Row = Report["otherChecks"][number];
/** Where each check's picture is framed: its cases and what was marked on them. */
type Frames = ReadonlyMap<string, Focus | null>;
type Link_ = Viewer["link"];

export async function PalletView({ viewer, id }: { viewer: Viewer; id: string }) {
  if (!isUuid(id)) notFound();
  const { source, demo, link } = viewer;
  const here = link(`/pallets/${id}`);
  const [report, checks, all] = await Promise.all([palletReport(source, id), source.listChecks({ palletId: id }), source.listPallets()]);
  if (!report) notFound();
  const verify = verification(report.pallet, checks);
  const scene = palletScene(buildStack(report.pallet, checks), report.pallet.caseSize);
  const { pallet, summary, otherChecks } = report;
  // Layers in the order they are photographed: bottom up as a pallet is built, top down as it is broken down.
  const layers = pallet.flow === "breakdown" ? report.layers.toReversed() : report.layers;
  const session = sessionsOf(all.filter((p) => (p.id === id || !p.archivedAt) && sessionKey(p) === sessionKey(pallet)))[0];
  const no = session.pallets.findIndex((p) => p.id === id);
  const next = session.pallets[no + 1];
  // Breaking down, the incoming pallet comes first and the cases last; building, the other way round.
  const before = otherChecks.filter((c) => (pallet.flow === "breakdown" ? c.kind === "pallet" : c.kind === "case"));
  const after = otherChecks.filter((c) => !before.includes(c));
  const frames: Frames = new Map(checks.map((c) => [c.id, focusOfCheck(c.details, c.findings)]));
  const labels = codesAcross(checks.filter((c) => c.hasPhoto), photoName);

  return (
    <>
      <nav aria-label="Where this pallet is" className="flex flex-wrap items-baseline gap-x-2 text-sm text-zinc-500">
        <Link href={link("/pallets")} className="underline">
          All pallets
        </Link>
        <span aria-hidden>›</span>
        {pallet.archivedAt ? (
          <span>Archived</span>
        ) : (
          <Link href={link(`/pallets/session/${session.id}`)} className="underline">
            Session of <LocalTime iso={session.startedAt} withDate />
          </Link>
        )}
        <span aria-hidden>›</span>
        <span className="text-zinc-300">
          Pallet {no + 1} of {session.pallets.length}
        </span>
        {next && (
          <Link href={link(`/pallets/${next.id}`)} className="ml-auto underline">
            Next: Pallet {no + 2}
          </Link>
        )}
      </nav>
      <header className="flex flex-col gap-2">
        <p className="eyebrow">
          {FLOW_LABEL[pallet.flow]}
          {pallet.archivedAt ? " · Archived" : ""}
        </p>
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
          . {summary.total} check{summary.total === 1 ? "" : "s"}: {summary.pass} passed, {summary.review} to review, {summary.fail} failed.
          {!demo && (
            <>
              {" "}
              <a href={`/api/v1/checks?pallet=${pallet.id}&format=csv&limit=5000`} download className="underline">
                Download as CSV
              </a>
            </>
          )}
        </p>
        {!demo && (
          <>
            <PalletActions id={pallet.id} label={pallet.label} archived={!!pallet.archivedAt} checks={summary.total} />
            <RecheckButton photos={photosToRecheck(checks, verify.steps.map((s) => s.checkId))} />
          </>
        )}
      </header>

      <VerificationPanel v={verify} from={here} link={link} demo={demo} />

      {summary.total > 0 && (
        <section aria-labelledby="stack-3d" className="flex flex-col gap-3">
          <h2 id="stack-3d" className="text-xl font-semibold tracking-tight">
            The pallet in 3D
          </h2>
          {demo ? (
            pallet.caseSize && <p className="text-sm text-zinc-500">Case size: {caseSizeLabel(pallet.caseSize)}</p>
          ) : (
            <CaseSizeEditor id={pallet.id} name={palletBase(pallet.label)} caseSize={pallet.caseSize ?? null} />
          )}
          <Stack3D
            scene={scene}
            label={`3D view of ${pallet.label}: ${verify.done} of ${verify.total} steps photographed. The details are listed below the view.`}
            legend={[
              { tone: "pass", label: "Pass" },
              { tone: "review", label: "Review" },
              { tone: "fail", label: "Fail" },
              { tone: "none", label: "Not checked" },
              { tone: "empty", label: "No photo yet" },
            ]}
            hint="Each case shows what any photo of it found, from above or from the side. The band along the base is that side's own result. Tap any of them to see what was found. Drag to turn the pallet; pinch or scroll to zoom."
          />
        </section>
      )}

      {summary.total === 0 && <p className="text-zinc-600 dark:text-zinc-400">No checks saved to this pallet yet.</p>}

      {before.length > 0 && <Stage title={before[0].stage} rows={before} frames={frames} from={here} link={link} />}

      {layers.length > 0 && (
        // The layers side by side, bottom layer first, each with its photos (retakes too) in its own column.
        <section aria-labelledby="layers" className="flex flex-col gap-3">
          <h2 id="layers" className="text-xl font-semibold tracking-tight">
            Layers, from above
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {layers.map((l) => (
              <section key={l.layer} aria-labelledby={`layer-${l.layer}`} className="flex min-w-0 flex-col gap-2">
                <h3 id={`layer-${l.layer}`} className="text-lg font-semibold tracking-tight">
                  Layer {l.layer}
                </h3>
                {l.slotProblems.length > 0 && (
                  <ul className="flex flex-col gap-1 text-sm">
                    {l.slotProblems.map((p, i) => (
                      <li key={i} className={p.verdict === "fail" ? "text-critical" : "text-amber-500"}>
                        Slot {p.slot}: {p.detail}
                      </li>
                    ))}
                  </ul>
                )}
                <CheckGrid rows={l.checks} frames={frames} from={here} link={link} column />
              </section>
            ))}
          </div>
        </section>
      )}

      {after.length > 0 && <Stage title={after[0].stage} rows={after} frames={frames} from={here} link={link} />}

      {summary.total > 0 && (
        <CodeList
          title="Barcodes and QR codes on this pallet"
          codes={labels.read ? labels.codes : null}
          unread={labels.failed}
          note={
            labels.notRead
              ? `${labels.notRead} photo${labels.notRead === 1 ? " was" : "s were"} saved before codes were read${demo ? "." : ": Re-check reads them."}`
              : null
          }
        />
      )}
    </>
  );
}

/** Which photo a case was in, for naming it outside layer photos: "Front 3", "Case photo 1". */
function photoName(c: CodeSource): string {
  const side = c.details.side;
  if (c.kind === "pallet" && typeof side === "string" && side in FACE_LABEL) return FACE_LABEL[side as keyof typeof FACE_LABEL];
  return c.kind === "case" ? "Case photo" : "Photo";
}

function Stage({ title, rows, frames, from, link }: { title: string; rows: Row[]; frames: Frames; from: string; link: Link_ }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold tracking-tight first-letter:uppercase">{title}</h2>
      <CheckGrid rows={rows} frames={frames} from={from} link={link} />
    </section>
  );
}

/** The checks, each opening its own page with a way back here (`from`); `column`: one above another. */
function CheckGrid({ rows, frames, from, link, column = false }: { rows: Row[]; frames: Frames; from: string; link: Link_; column?: boolean }) {
  return (
    <ul className={column ? "flex flex-col gap-4" : "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"}>
      {rows.map((r) => (
        <li key={r.id}>
          <Link href={withFrom(link(`/checks/${r.id}`), from)} className="panel flex h-full flex-col gap-2 p-3 transition hover:border-white/25">
            {r.picture && (
              <FocusFrame focus={frames.get(r.id) ?? null} square className="bg-zinc-100 dark:bg-zinc-900">
                {(cls) => (
                  // A private photo served by our own route: next/image can't fetch it with the session.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={link(`/api/checks/${r.id}/${r.picture}${r.pictureVersion && r.picture === "found" ? `?v=${r.pictureVersion}` : ""}`)} alt="" loading="lazy" className={cls} />
                )}
              </FocusFrame>
            )}
            <span className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <VerdictBadge verdict={r.verdict} size="sm" />
              <span className="text-zinc-600 first-letter:uppercase dark:text-zinc-400">
                {r.face ? <span className="font-medium text-foreground">{FACE_LABEL[r.face]}</span> : r.stage} · <LocalTime iso={r.capturedAt} />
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

const RESULT_STYLE = {
  verified: "border-good/60 bg-good/10",
  review: "border-warning/60 bg-warning/10",
  rejected: "border-critical/60 bg-critical/10",
} as const;

/** The guided sequence's progress and, once every step is in, its result. */
function VerificationPanel({ v, from, link, demo }: { v: Verification; from: string; link: Link_; demo: boolean }) {
  return (
    <section aria-labelledby="verification" className={`panel flex flex-col gap-3 p-4 ${v.result ? RESULT_STYLE[v.result] : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="verification" className="text-lg font-semibold tracking-tight">
          {v.name}
        </h2>
        <p className="font-medium">
          {v.result ? RESULT_LABEL[v.result] : `${v.done} of ${v.total} steps`}
          {!v.result && v.verdict && v.verdict !== "pass" && <span className="text-zinc-400"> (problems so far)</span>}
        </p>
      </div>
      <ol className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {v.steps.map((s, i) =>
          s.checkId ? (
            // A green border while Re-check is checking this step's photo.
            <RecheckMark key={i} checkId={s.checkId}>
              {s.verdict ? <VerdictIcon verdict={s.verdict} /> : <span aria-hidden className="inline-block size-3.5 border border-zinc-500" />}
              <Link href={withFrom(link(`/checks/${s.checkId}`), from)} className="underline-offset-2 hover:underline">
                {i + 1}. {s.label}
              </Link>
            </RecheckMark>
          ) : (
            <li key={i} className="-mx-1.5 flex items-center gap-2 border-2 border-transparent px-1.5 py-0.5">
              {s.verdict ? <VerdictIcon verdict={s.verdict} /> : <span aria-hidden className="inline-block size-3.5 border border-zinc-500" />}
              <span className="text-zinc-500">
                {i + 1}. {s.label} <span className="sr-only">(not photographed yet)</span>
              </span>
            </li>
          ),
        )}
      </ol>
      {!v.complete && !demo && (
        <p className="text-sm text-zinc-400">
          Take the missing steps on the{" "}
          <Link href="/capture" className="underline">
            camera page
          </Link>{" "}
          with this pallet picked and the guided sequence started.
        </p>
      )}
    </section>
  );
}
