import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { getSignedIn } from "@/lib/backend/server";
import { FLOW_LABEL, palletBase, savedKey, sessionKey, sessionsOf } from "@/lib/checks/pallets";
import { photosToRecheck } from "@/lib/checks/recheck";
import { dbSource, isUuid } from "@/lib/records/db-source";
import { palletKey, palletSizes, palletTypes } from "@/lib/records/pallet-types";
import type { LineCheck, LinePallet } from "@/lib/records/types";
import { RESULT_LABEL, verification } from "@/lib/records/verification";
import { CaseSizeEditor } from "../../case-size-editor";
import { RecheckButton } from "../../recheck-button";
import { Counts, plural, SizeCard } from "../../size-card";

export const metadata: Metadata = { title: "Session" };

/** One session: the average of its pallets on one model, and each pallet to open on its own. */
export default function SessionPage({ params }: PageProps<"/pallets/session/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/pallets" className="text-sm text-zinc-500 underline">
        All pallets
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading the session…</p>}>
        <Session params={params} />
      </Suspense>
    </main>
  );
}

const RESULT_COLOR = { verified: "text-good", review: "text-warning", rejected: "text-critical" } as const;

async function Session({ params }: { params: PageProps<"/pallets/session/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href={`/login?next=/pallets/session/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this session.
      </p>
    );
  }
  const source = dbSource(user.db);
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
        <CaseSizeEditor id={pallets[0].id} name={palletBase(pallets[0].label)} caseSize={caseSize} />
        <RecheckButton photos={photosToRecheck(photos)} />
      </header>
      {types.map((t) => (
        <SizeCard key={t.key} t={t} title="Pallets" caseSize={caseSize}>
          <PalletRows rows={numbered.filter((x) => x.key === t.key)} />
        </SizeCard>
      ))}
      {waiting.length > 0 && (
        <article aria-labelledby="waiting" className="panel flex flex-col gap-3 p-4 sm:p-5">
          <h2 id="waiting" className="text-lg font-semibold tracking-tight">
            No layer or side photos yet
          </h2>
          <PalletRows rows={waiting} />
        </article>
      )}
    </>
  );
}

function PalletRows({ rows }: { rows: { p: LinePallet; no: number; checks: LineCheck[] }[] }) {
  return (
    <ol className="text-sm">
      {rows.map(({ p, no, checks }) => {
        const v = verification(p, checks);
        const count = (x: LineCheck["verdict"]) => checks.filter((c) => c.verdict === x).length;
        return (
          <li key={p.id} data-pallet-no={no} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-hairline py-2 first:border-t-0">
            <Link href={`/pallets/${p.id}`} className="font-medium underline">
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
