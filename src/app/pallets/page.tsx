import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { SampleNote } from "@/components/sample-note";
import { VerdictBadge } from "@/components/verdict";
import { getStore } from "@/lib/results/store";

export const metadata: Metadata = { title: "Pallets" };

export default function PalletsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Pallets</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Each pallet&apos;s map shows which case went in which slot, and how each case and layer checked out.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading pallets…</p>}>
        <PalletList />
      </Suspense>
    </main>
  );
}

async function PalletList() {
  const store = getStore();
  const pallets = await store.listPallets();
  const cards = await Promise.all(
    pallets.map(async (p) => {
      const results = await store.listResults({ palletId: p.id });
      const cases = results.filter((r) => r.kind === "case");
      const layers = results.filter((r) => r.kind === "layer");
      const final = results.find((r) => r.kind === "pallet");
      return {
        p,
        checked: cases.length,
        rejected: cases.filter((c) => c.kind === "case" && !c.placedAt).length,
        layersDone: layers.length,
        layerProblems: layers.filter((l) => l.verdict !== "pass").length,
        final,
      };
    }),
  );

  return (
    <>
      {store.isSample && <SampleNote />}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ p, checked, rejected, layersDone, layerProblems, final }) => (
          <li key={p.id}>
            <Link
              href={`/pallets/${p.id}`}
              className="flex h-full flex-col gap-2 rounded-lg border border-zinc-200 p-4 hover:border-zinc-400 dark:border-zinc-800 dark:hover:border-zinc-600"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">{p.id}</span>
                {final ? (
                  <VerdictBadge verdict={final.verdict} size="sm" />
                ) : (
                  <span className="text-sm text-zinc-500">Being built</span>
                )}
              </div>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Started <LocalTime iso={p.startedAt} withDate />
              </p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                <dt className="text-zinc-500">Layers</dt>
                <dd className="tabular-nums">
                  {layersDone} of {p.layersPlanned}
                </dd>
                <dt className="text-zinc-500">Cases checked</dt>
                <dd className="tabular-nums">{checked}</dd>
                <dt className="text-zinc-500">Rejected</dt>
                <dd className="tabular-nums">{rejected}</dd>
                <dt className="text-zinc-500">Layers flagged</dt>
                <dd className="tabular-nums">{layerProblems}</dd>
              </dl>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
