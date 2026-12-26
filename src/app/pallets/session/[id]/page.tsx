import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ownerViewer } from "@/lib/backend/viewer";
import { isUuid } from "@/lib/records/db-source";
import { SessionView } from "../../session-view";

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

async function Session({ params }: { params: PageProps<"/pallets/session/[id]">["params"] }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const viewer = await ownerViewer();
  if (!viewer) {
    return (
      <p>
        <Link href={`/login?next=/pallets/session/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this session.
      </p>
    );
  }
  return <SessionView viewer={viewer} id={id} />;
}
