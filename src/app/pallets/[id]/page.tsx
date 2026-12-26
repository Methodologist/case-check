import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ownerViewer } from "@/lib/backend/viewer";
import { isUuid } from "@/lib/records/db-source";
import { PalletView } from "../pallet-view";

export const metadata: Metadata = { title: "Pallet" };

export default function PalletPage({ params }: PageProps<"/pallets/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">Loading the pallet…</p>}>
        <PalletMap params={params} />
      </Suspense>
    </main>
  );
}

async function PalletMap({ params }: { params: PageProps<"/pallets/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const viewer = await ownerViewer();
  if (!viewer) {
    return (
      <p>
        <Link href={`/login?next=/pallets/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this pallet.
      </p>
    );
  }
  return <PalletView viewer={viewer} id={id} />;
}
