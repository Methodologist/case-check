/**
 * The pallets list, by pallet size: shared by the owner's pallets page and the read-only demo, which shows the
 * same with nothing to change (no size editors, no archive).
 */
import Link from "next/link";
import { LocalTime } from "@/components/local-time";
import { listPallets } from "@/lib/assistant/tools";
import type { Viewer } from "@/lib/backend/viewer";
import { caseSizeLabel, FLOW_LABEL, savedKey, sessionsOf, sizeLabel, type PalletSession, type SavedPallet } from "@/lib/checks/pallets";
import { flowsByRecent, palletsBySize, palletSizes, palletTypes } from "@/lib/records/pallet-types";
import { FLOWS, type Flow, type LineCheck } from "@/lib/records/types";
import { CaseSizeEditor } from "./case-size-editor";
import { Counts, plural, SizeCard } from "./size-card";
import { SizeEditor } from "./size-editor";

type Row = Awaited<ReturnType<typeof listPallets>>["pallets"][number];
type Sizes = ReturnType<typeof palletSizes>;
type Search = Awaited<PageProps<"/pallets">["searchParams"]>;

export async function PalletsView({ viewer, sp }: { viewer: Viewer; sp: Search }) {
  const { source, link, demo } = viewer;
  let all: Row[], layers, sides;
  try {
    [{ pallets: all }, layers, sides] = await Promise.all([listPallets(source), source.listChecks({ kind: "layer" }), source.listChecks({ kind: "pallet" })]);
  } catch (e) {
    return <p className="text-red-700 dark:text-red-400">The pallets couldn&apos;t be loaded ({e instanceof Error ? e.message : String(e)}).</p>;
  }
  const archived = all.filter((p) => p.archivedAt);
  if (sp.archived === "1" && !demo) return <ArchivedList pallets={archived} />;

  const flow: Flow | undefined = sp.flow === "build" || sp.flow === "breakdown" ? sp.flow : undefined;
  // ?name= shows one saved pallet alone, model and all (the camera page's "Past sessions").
  const only = typeof sp.name === "string" ? sp.name : null;
  const pallets = all.filter((p) => (!only || savedKey(p) === only) && (!flow || p.flow === flow));
  const checks = [...layers, ...sides];
  const { loose } = palletTypes(pallets, checks);
  // Palletizing and depalletizing are different cells with different problems, so each has its own models and
  // lists; the default view shows both, under their own headings, the one worked on most recently first.
  const flows = flowsByRecent(flow ? [flow] : FLOWS, pallets, checks);
  const headed = !flow && !only;
  return (
    <section aria-labelledby="types" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="types" className="scroll-mt-36 text-xl font-semibold tracking-tight">
          Where problems happen, by pallet type
        </h2>
        {only ? (
          <Link href={link("/pallets")} className="text-sm underline">
            Back to all current pallets
          </Link>
        ) : (
          <nav aria-label="Which pallets" className="flex flex-wrap gap-3 text-sm">
            {FLOW_FILTER.map((f) => (
              <Link
                key={f.label}
                href={link(f.value ? `/pallets?flow=${f.value}` : "/pallets")}
                aria-current={flow === f.value ? "page" : undefined}
                className={flow === f.value ? "font-medium underline" : "text-zinc-400 hover:underline"}
              >
                {f.label}
              </Link>
            ))}
            {archived.length > 0 && !demo && (
              <Link href="/pallets?archived=1" className="text-zinc-400 hover:underline">
                Archived ({archived.length})
              </Link>
            )}
          </nav>
        )}
      </div>
      <p className="text-zinc-600 dark:text-zinc-400">
        Palletizing and depalletizing each have their own models. One model per size (length × width × height, in cases), and per case size where pallets of one size have different cases: the
        average of every pallet in the sessions beside it, drawn at its case size where that is set. Open a session for the
        average of its own pallets, and a pallet there to see it alone. {demo ? "Each layer's length and width" : "Until you set a size, its length and width"} are
        read from the photos. Each case counts once per pallet, by its worst photo{demo ? "" : "; archived pallets are left out"}.
      </p>
      {flows.length === 0 && <p className="text-zinc-600 dark:text-zinc-400">No pallets yet.</p>}
      {flows.map((f) => (
        <FlowSection key={f} flow={f} headed={headed} pallets={pallets.filter((p) => p.flow === f)} checks={checks} viewer={viewer} />
      ))}
      {loose > 0 && !only && !demo && (
        <p className="text-sm text-zinc-500">
          {plural(loose, "layer photo")} not counted here: saved without a pallet, so there is no size to put{" "}
          {loose === 1 ? "it" : "them"} under.
        </p>
      )}
    </section>
  );
}

/** What each kind of cell is called, as a section heading. */
const FLOW_SECTION: Record<Flow, { title: string; note: string }> = {
  build: { title: "Palletizing", note: "Pallets being built: each layer from above as it is placed, then the finished pallet's sides." },
  breakdown: { title: "Depalletizing", note: "Incoming pallets being broken down: the sides on arrival, then each layer from the top before it is picked." },
};

/** One kind of cell's pallets: a model and sessions per pallet size, from its own pallets' photos only. */
function FlowSection({ flow, headed, pallets, checks, viewer }: { flow: Flow; headed: boolean; pallets: Row[]; checks: LineCheck[]; viewer: Viewer }) {
  const sizes = palletSizes(pallets, checks);
  const { types } = palletTypes(pallets, checks, sizes);
  const lists = palletsBySize(pallets, sizes);
  const waiting = [...lists].filter(([key]) => !types.some((t) => t.key === key)).flatMap(([, saved]) => saved);
  const id = `flow-${flow}`;
  return (
    <section aria-labelledby={headed ? id : undefined} aria-label={headed ? undefined : FLOW_SECTION[flow].title} className="flex flex-col gap-4">
      {headed && (
        <header className="mt-2 flex flex-col gap-1 border-b border-hairline pb-2">
          <h3 id={id} className="text-2xl font-semibold tracking-tight">
            {FLOW_SECTION[flow].title} <span className="text-base font-normal text-zinc-500">({FLOW_LABEL[flow].toLowerCase()})</span>
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{FLOW_SECTION[flow].note}</p>
        </header>
      )}
      {[...Map.groupBy(types, (t) => t.key.split("@")[0])].map(([size, group]) =>
        group.length === 1 ? (
          <SizeCard key={group[0].key} t={group[0]} title="Sessions">
            <SessionList saved={lists.get(group[0].key) ?? []} sizes={sizes} viewer={viewer} />
          </SizeCard>
        ) : (
          // One pallet size with several case sizes: a model for each, under the size.
          <section key={size} aria-labelledby={`size-${flow}-${size}`} className="flex flex-col gap-3">
            <h4 id={`size-${flow}-${size}`} className="text-2xl font-semibold tracking-tight tabular-nums">
              {group[0].grid ? sizeLabel({ wide: group[0].grid.cols, deep: group[0].grid.rows }, group[0].layers) : "Size not set"}
              <span className="ml-3 text-sm font-normal text-zinc-600 dark:text-zinc-400">{plural(group.length, "case size")}</span>
            </h4>
            {group.map((t) => (
              <SizeCard key={t.key} t={t} title="Sessions" sub>
                <SessionList saved={lists.get(t.key) ?? []} sizes={sizes} viewer={viewer} />
              </SizeCard>
            ))}
          </section>
        ),
      )}
      {waiting.length > 0 && (
        <article aria-labelledby={`waiting-${flow}`} className="panel flex flex-col gap-4 p-4 sm:p-5">
          <h4 id={`waiting-${flow}`} className="text-lg font-semibold tracking-tight">
            No layer or side photos yet
          </h4>
          <SessionList saved={waiting} sizes={sizes} viewer={viewer} />
        </article>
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

/** Saved pallets with their sessions, newest first, and each pallet's size (to change, for the owner). */
function SessionList({ saved, sizes, viewer }: { saved: SavedPallet<Row>[]; sizes: Sizes; viewer: Viewer }) {
  return (
    <ul className="flex flex-col gap-5 text-sm">
      {saved.map((g) => {
        const known = sizes.get(g.pallets[0].id);
        const sessions = sessionsOf(g.pallets);
        const older = sessions.slice(SESSIONS_SHOWN);
        const caseSize = g.pallets.find((p) => p.caseSize)?.caseSize ?? null;
        const layers = known?.layers ?? g.layersPlanned;
        return (
          <li key={g.key} data-pallet={g.name} className="flex min-w-0 flex-col gap-1">
            <p className="break-words font-semibold">
              {g.name} <span className="font-normal text-zinc-500">{FLOW_LABEL[g.flow].toLowerCase()}</span>
            </p>
            {viewer.demo ? (
              <p className="text-zinc-600 dark:text-zinc-400">
                {known ? `${sizeLabel(known.size, layers)} cases` : "Size not read yet"}
                {caseSize ? ` · cases ${caseSizeLabel(caseSize)}` : ""}
              </p>
            ) : (
              <div className="text-zinc-600 dark:text-zinc-400">
                <SizeEditor id={g.pallets[0].id} name={g.name} size={known?.size ?? null} layers={layers} fromPhotos={known?.from === "photos"} />
                <CaseSizeEditor id={g.pallets[0].id} name={g.name} caseSize={caseSize} />
              </div>
            )}
            <ul>
              {sessions.slice(0, SESSIONS_SHOWN).map((x) => (
                <SessionRow key={x.id} session={x} link={viewer.link} />
              ))}
            </ul>
            {older.length > 0 && (
              <details>
                <summary className="cursor-pointer text-zinc-500">{plural(older.length, "older session")}</summary>
                <ul>
                  {older.map((x) => (
                    <SessionRow key={x.id} session={x} link={viewer.link} />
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

function SessionRow({ session, link }: { session: PalletSession<Row>; link: Viewer["link"] }) {
  const sum = (k: "checks" | "fail" | "review") => session.pallets.reduce((n, p) => n + p[k], 0);
  return (
    <li className={ROW}>
      <Link href={link(`/pallets/session/${session.id}`)} className="font-medium underline">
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
