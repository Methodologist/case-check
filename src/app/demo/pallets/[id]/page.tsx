import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PalletView } from "@/app/pallets/pallet-view";
import { demoViewer } from "@/lib/backend/viewer";

export const metadata: Metadata = { title: "Pallet" };

export default function DemoPalletPage({ params }: PageProps<"/demo/pallets/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">Loading the pallet…</p>}>
        <Pallet params={params} />
      </Suspense>
    </main>
  );
}

async function Pallet({ params }: { params: PageProps<"/demo/pallets/[id]">["params"] }) {
  const { id } = await params;
  const viewer = demoViewer();
  if (!viewer) notFound();
  return <PalletView viewer={viewer} id={id} />;
}
