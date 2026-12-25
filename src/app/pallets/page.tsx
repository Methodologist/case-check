import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { listPallets } from "@/lib/assistant/tools";
import { getSignedIn } from "@/lib/backend/server";
import { FLOW_LABEL, savedKey, sessionsOf, sizeLabel, type PalletSession, type SavedPallet } from "@/lib/checks/pallets";
import { dbSource } from "@/lib/records/db-source";
import { palletsBySize, palletSizes, palletTypes } from "@/lib/records/pallet-types";
import type { Flow } from "@/lib/records/types";
import { Counts, plural, SizeCard } from "./size-card";
import { CaseSizeEditor } from "./case-size-editor";
import { SizeEditor } from "./size-editor";

export const metadata: Metadata = { title: "Pallets" };

export default function PalletsPage({ searchParams }: PageProps<"/pallets">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Records</p>
        <h1 className="text-3xl font-semibold tracking-tight">Pallets</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Pallets being built, and incoming pallets being broken down, by size. Start one on the{" "}
          <Link href="/capture" className="underline">
            camera page
          </Link>
          .
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading pallets…</p>}>
        <Pallets searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

type Row = Awaited<ReturnType<typeof listPallets>>["pallets"][number];
type Sizes = ReturnType<typeof palletSizes>;

async function Pallets({ searchParams }: { searchParams: PageProps<"/pallets">["searchParams"] }) {
  const sp = await searchParams;
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/pallets" className="underline">
          Sign in
        </Link>{" "}
        to see pallets.
      </p>
    );
  }
  let all: Row[], layers, sides;
  try {
    const source = dbSource(user.db);
    [{ pallets: all }, layers, sides] = await Promise.all([listPallets(source), source.listChecks({ kind: "layer" }), source.listChecks({ kind: "pallet" })]);
  } catch (e) {
    return <p className="text-red-700 dark:text-red-400">The pallets couldn&apos;t be loaded ({e instanceof Error ? e.message : String(e)}).</p>;
  }
  const archived = all.filter((p) => p.archivedAt);
  if (sp.archived === "1") return <ArchivedList pallets={archived} />;

  const flow = sp.flow === "build" || sp.flow === "breakdown" ? sp.flow : undefined;
  // ?name= shows one saved pallet alone, model and all (the camera page's "Past sessions").
  const only = typeof sp.name === "string" ? sp.name : null;
  const pallets = all.filter((p) => (!only || savedKey(p) === only) && (!flow || p.flow === flow));
  const checks = [...layers, ...sides];
  const sizes = palletSizes(pallets, checks);
  const { types, loose } = palletTypes(pallets, checks, sizes);
  const lists = palletsBySize(pallets, sizes);
  const waiting = [...lists].filter(([key]) => !types.some((t) => t.key === key)).flatMap(([, saved]) => saved);
  return (
    <section aria-labelledby="types" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="types" className="scroll-mt-36 text-xl font-semibold tracking-tight">
          Where problems happen, by pallet type
        </h2>
        {only ? (
          <Link href="/pallets" className="text-sm underline">
            Back to all current pallets
          </Link>
        ) : (
          <nav aria-label="Which pallets" className="flex flex-wrap gap-3 text-sm">
            {FLOW_FILTER.map((f) => (
              <Link
                key={f.label}
                href={f.value ? `/pallets?flow=${f.value}` : "/pallets"}
                aria-current={flow === f.value ? "page" : undefined}
                className={flow === f.value ? "font-medium underline" : "text-zinc-400 hover:underline"}
              >
                {f.label}
              </Link>
            ))}
            {archived.length > 0 && (
              <Link href="/pallets?archived=1" className="text-zinc-400 hover:underline">
                Archived ({archived.length})
              </Link>
            )}
          </nav>
        )}
      </div>
      <p className="text-zinc-600 dark:text-zinc-400">
        One model per size (length × width × height, in cases), and per case size where pallets of one size have different cases: the
        average of every pallet in the sessions beside it, drawn at its case size where that is set. Open a session for the
        average of its own pallets, and a pallet there to see it alone. Until you set a size, its length and width are read from the
        photos. Each case counts once per pallet, by its worst photo; archived pallets are left out.
      </p>
      {lists.size === 0 && <p className="text-zinc-600 dark:text-zinc-400">No pallets yet.</p>}
      {[...Map.groupBy(types, (t) => t.key.split("@")[0])].map(([size, group]) =>
        group.length === 1 ? (
          <SizeCard key={group[0].key} t={group[0]} title="Sessions">
            <SessionList saved={lists.get(group[0].key) ?? []} sizes={sizes} />
          </SizeCard>
        ) : (
          // One pallet size with several case sizes: a model for each, under the size.
          <section key={size} aria-labelledby={`size-${size}`} className="flex flex-col gap-3">
            <h3 id={`size-${size}`} className="text-2xl font-semibold tracking-tight tabular-nums">
              {group[0].grid ? sizeLabel({ wide: group[0].grid.cols, deep: group[0].grid.rows }, group[0].layers) : "Size not set"}
              <span className="ml-3 text-sm font-normal text-zinc-600 dark:text-zinc-400">{plural(group.length, "case size")}</span>
            </h3>
            {group.map((t) => (
              <SizeCard key={t.key} t={t} title="Sessions" sub>
                <SessionList saved={lists.get(t.key) ?? []} sizes={sizes} />
              </SizeCard>
            ))}
          </section>
        ),
      )}
      {waiting.length > 0 && (
        <article aria-labelledby="waiting" className="panel flex flex-col gap-4 p-4 sm:p-5">
          <h3 id="waiting" className="text-lg font-semibold tracking-tight">
            No layer or side photos yet
          </h3>
          <SessionList saved={waiting} sizes={sizes} />
        </article>
      )}
      {loose > 0 && !only && (
        <p className="text-sm text-zinc-500">
          {plural(loose, "layer photo")} not counted here: saved without a pallet, so there is no size to put{" "}
          {loose === 1 ? "it" : "them"} under.
        </p>
      )}
    </section>
  );
}

function ArchivedList({ pallets }: { pallets: Row[] }) {
  return (
    <section aria-labelledby="archived" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="archived" className="text-xl font-semibold tracking-tight">
          Archived pallets
        </h2>
        <Link href="/pallets" className="text-sm underline">
          Back to all current pallets
        </Link>
      </div>
      <p className="text-sm text-zinc-600 dark:text-zinc-400">
        Archived pallets keep their checks and photos but are left out of the camera page and the problem map. Open one to restore or
        delete it.
      </p>
      {pallets.length ? (
        <ul className="panel px-4 py-1 text-sm">
          {pallets.map((p) => (
            <li key={p.id} className={ROW}>
              <Link href={`/pallets/${p.id}`} className="break-words font-medium underline">
                {p.label}
              </Link>
              <Counts checks={p.checks} fail={p.fail} review={p.review} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-zinc-600 dark:text-zinc-400">No archived pallets.</p>
      )}
    </section>
  );
}

/** Sessions shown before the rest are folded away, so a long run doesn't stretch its card. */
const SESSIONS_SHOWN = 5;

/** Saved pallets with their sessions, newest first, and each pallet's size to change. */
function SessionList({ saved, sizes }: { saved: SavedPallet<Row>[]; sizes: Sizes }) {
  return (
    <ul className="flex flex-col gap-5 text-sm">
      {saved.map((g) => {
        const known = sizes.get(g.pallets[0].id);
        const sessions = sessionsOf(g.pallets);
        const older = sessions.slice(SESSIONS_SHOWN);
        return (
          <li key={g.key} data-pallet={g.name} className="flex min-w-0 flex-col gap-1">
            <p className="break-words font-semibold">
              {g.name} <span className="font-normal text-zinc-500">{FLOW_LABEL[g.flow].toLowerCase()}</span>
            </p>
            <div className="text-zinc-600 dark:text-zinc-400">
              <SizeEditor id={g.pallets[0].id} name={g.name} size={known?.size ?? null} layers={known?.layers ?? g.layersPlanned} fromPhotos={known?.from === "photos"} />
              <CaseSizeEditor id={g.pallets[0].id} name={g.name} caseSize={g.pallets.find((p) => p.caseSize)?.caseSize ?? null} />
            </div>
            <ul>
              {sessions.slice(0, SESSIONS_SHOWN).map((x) => (
                <SessionRow key={x.id} session={x} />
              ))}
            </ul>
            {older.length > 0 && (
              <details>
                <summary className="cursor-pointer text-zinc-500">{plural(older.length, "older session")}</summary>
                <ul>
                  {older.map((x) => (
                    <SessionRow key={x.id} session={x} />
                  ))}
                </ul>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const ROW = "flex flex-wrap items-baseline justify-between gap-x-3 border-t border-hairline py-2";

function SessionRow({ session }: { session: PalletSession<Row> }) {
  const sum = (k: "checks" | "fail" | "review") => session.pallets.reduce((n, p) => n + p[k], 0);
  return (
    <li className={ROW}>
      <Link href={`/pallets/session/${session.id}`} className="font-medium underline">
        <LocalTime iso={session.startedAt} withDate />
      </Link>
      <span className="text-zinc-500">
        {plural(session.pallets.length, "pallet")}
        {session.pallets.some((p) => !p.finishedAt) && ", in progress"}
      </span>
      <Counts checks={sum("checks")} fail={sum("fail")} review={sum("review")} />
    </li>
  );
}

const FLOW_FILTER: { value: Flow | undefined; label: string }[] = [
  { value: undefined, label: "All pallets" },
  { value: "build", label: "Built" },
  { value: "breakdown", label: "Broken down" },
];
