/**
 * One session: the average of its pallets on one model, and each pallet to open on its own. Shared by the
 * owner's session page and the read-only demo (no case size editor, no Re-check).
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { LocalTime } from "@/components/local-time";
import type { Viewer } from "@/lib/backend/viewer";
import { caseSizeLabel, FLOW_LABEL, palletBase, savedKey, sessionKey, sessionsOf } from "@/lib/checks/pallets";
import { photosToRecheck } from "@/lib/checks/recheck";
import { isUuid } from "@/lib/records/db-source";
import { palletKey, palletSizes, palletTypes } from "@/lib/records/pallet-types";
import type { LineCheck, LinePallet } from "@/lib/records/types";
import { RESULT_LABEL, verification } from "@/lib/records/verification";
import { CaseSizeEditor } from "./case-size-editor";
import { RecheckButton } from "./recheck-button";
import { Counts, plural, SizeCard } from "./size-card";

const RESULT_COLOR = { verified: "text-good", review: "text-warning", rejected: "text-critical" } as const;

export async function SessionView({ viewer, id }: { viewer: Viewer; id: string }) {
  if (!isUuid(id)) notFound();
  const { source, demo, link } = viewer;
  const [all, checks] = await Promise.all([source.listPallets(), source.listChecks()]);
  const session = sessionsOf(all.filter((p) => !p.archivedAt && sessionKey(p) === id))[0];
  if (!session) notFound();
  const { pallets } = session;
  // The size may be known only from the same saved pallet's other sessions.
  const same = all.filter((p) => savedKey(p) === savedKey(pallets[0]));
  const sizes = palletSizes(same, checks);
  // Set on every session of the saved pallet; the newest one that has it, in case an older session missed it.
  const caseSize = same.find((p) => p.caseSize)?.caseSize ?? null;
  const mine = Map.groupBy(checks.filter((c) => pallets.some((p) => p.id === c.palletId)), (c) => c.palletId!);
  const photos = [...mine.values()].flat();
  const { types } = palletTypes(pallets, photos, sizes);
  const numbered = pallets.map((p, i) => ({ p, no: i + 1, checks: mine.get(p.id) ?? [], key: palletKey(sizes.get(p.id)) }));
  const waiting = numbered.filter((x) => !types.some((t) => t.key === x.key));

  return (
    <>
      <header className="flex flex-col gap-2">
        <p className="eyebrow">{FLOW_LABEL[pallets[0].flow]}</p>
        <h1 className="text-3xl font-semibold tracking-tight">{palletBase(pallets[0].label)}</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Session started <LocalTime iso={session.startedAt} withDate />, {plural(pallets.length, "pallet")} and {plural(photos.length, "check")} so far.
          The model is the average of its pallets; open one to see it on its own.
        </p>
        {demo ? (
          caseSize && <p className="text-sm text-zinc-500">Case size: {caseSizeLabel(caseSize)}</p>
        ) : (
          <>
            <CaseSizeEditor id={pallets[0].id} name={palletBase(pallets[0].label)} caseSize={caseSize} />
            <RecheckButton photos={photosToRecheck(photos)} />
          </>
        )}
      </header>
      {types.map((t) => (
        <SizeCard key={t.key} t={t} title="Pallets" caseSize={caseSize}>
          <PalletRows rows={numbered.filter((x) => x.key === t.key)} link={link} />
        </SizeCard>
      ))}
      {waiting.length > 0 && (
        <article aria-labelledby="waiting" className="panel flex flex-col gap-3 p-4 sm:p-5">
          <h2 id="waiting" className="text-lg font-semibold tracking-tight">
            No layer or side photos yet
          </h2>
          <PalletRows rows={waiting} link={link} />
        </article>
      )}
    </>
  );
}

function PalletRows({ rows, link }: { rows: { p: LinePallet; no: number; checks: LineCheck[] }[]; link: Viewer["link"] }) {
  return (
    <ol className="text-sm">
      {rows.map(({ p, no, checks }) => {
        const v = verification(p, checks);
        const count = (x: LineCheck["verdict"]) => checks.filter((c) => c.verdict === x).length;
        return (
          <li key={p.id} data-pallet-no={no} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-hairline py-2 first:border-t-0">
            <Link href={link(`/pallets/${p.id}`)} className="font-medium underline">
              Pallet {no}
            </Link>
            <span className={v.result ? RESULT_COLOR[v.result] : "text-zinc-500"}>{v.result ? RESULT_LABEL[v.result] : `${v.done} of ${v.total} steps`}</span>
            <Counts checks={checks.length} fail={count("fail")} review={count("review")} />
          </li>
        );
      })}
    </ol>
  );
}
