import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { LocalTime } from "@/components/local-time";
import { listPallets } from "@/lib/assistant/tools";
import { getSignedIn } from "@/lib/backend/server";
import { FLOW_LABEL } from "@/lib/checks/pallets";
import { dbSource } from "@/lib/records/db-source";

export const metadata: Metadata = { title: "Pallets" };

export default function PalletsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Records</p>
        <h1 className="text-3xl font-semibold tracking-tight">Pallets</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Pallets being built, and incoming pallets being broken down, with every check saved to them. Start one on the{" "}
          <Link href="/capture" className="underline">
            camera page
          </Link>
          .
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading pallets…</p>}>
        <PalletList />
      </Suspense>
    </main>
  );
}

async function PalletList() {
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
  let pallets;
  try {
    pallets = (await listPallets(dbSource(user.db))).pallets;
  } catch (e) {
    return <p className="text-red-700 dark:text-red-400">The pallets couldn&apos;t be loaded ({e instanceof Error ? e.message : String(e)}).</p>;
  }
  if (!pallets.length) return <p className="text-zinc-600 dark:text-zinc-400">No pallets yet.</p>;
  return (
    <div className="panel overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-zinc-500">
          <tr>
            <th className="p-3 font-medium">Pallet</th>
            <th className="p-3 font-medium">Flow</th>
            <th className="p-3 font-medium">Started</th>
            <th className="p-3 font-medium">Status</th>
            <th className="p-3 text-right font-medium">Checks</th>
            <th className="p-3 text-right font-medium">Failed</th>
            <th className="p-3 text-right font-medium">Review</th>
          </tr>
        </thead>
        <tbody>
          {pallets.map((p) => (
            <tr key={p.id} className="border-t border-hairline">
              <td className="p-3">
                <Link href={`/pallets/${p.id}`} className="font-medium underline">
                  {p.label}
                </Link>
              </td>
              <td className="p-3">{FLOW_LABEL[p.flow]}</td>
              <td className="p-3">
                <LocalTime iso={p.startedAt} withDate />
              </td>
              <td className="p-3">{p.status === "finished" ? "Finished" : "In progress"}</td>
              <td className="p-3 text-right tabular-nums">{p.checks}</td>
              <td className={`p-3 text-right tabular-nums ${p.fail ? "font-semibold text-critical" : ""}`}>{p.fail}</td>
              <td className="p-3 text-right tabular-nums">{p.review}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
