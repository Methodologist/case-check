import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ownerViewer } from "@/lib/backend/viewer";
import { PalletsView } from "./pallets-view";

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

async function Pallets({ searchParams }: { searchParams: PageProps<"/pallets">["searchParams"] }) {
  const sp = await searchParams;
  const viewer = await ownerViewer();
  if (!viewer) {
    return (
      <p>
        <Link href="/login?next=/pallets" className="underline">
          Sign in
        </Link>{" "}
        to see pallets.
      </p>
    );
  }
  return <PalletsView viewer={viewer} sp={sp} />;
}
