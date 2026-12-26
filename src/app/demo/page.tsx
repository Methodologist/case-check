import type { Metadata } from "next";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PalletsView } from "@/app/pallets/pallets-view";
import { demoViewer } from "@/lib/backend/viewer";

export const metadata: Metadata = { title: "Pallets" };

export default function DemoPalletsPage({ searchParams }: PageProps<"/demo">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <p className="eyebrow">Records</p>
        <h1 className="text-3xl font-semibold tracking-tight">Pallets</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Pallets built and broken down, grouped by size, each with its sessions. A model shows where problems happened across
          every pallet of that size; open a session, then a pallet, then any photo to see what the checks found.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Loading pallets…</p>}>
        <Pallets searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Pallets({ searchParams }: { searchParams: PageProps<"/demo">["searchParams"] }) {
  const sp = await searchParams;
  // The demo reads no cookies, so nothing else marks this as request-time: without this, Next.js prerenders it and the
  // database client's request ids (crypto.randomUUID) fail the read, which shows as "not found".
  await io();
  const viewer = demoViewer();
  if (!viewer) notFound();
  return <PalletsView viewer={viewer} sp={sp} />;
}
