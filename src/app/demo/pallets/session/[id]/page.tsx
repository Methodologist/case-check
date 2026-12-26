import type { Metadata } from "next";
import Link from "next/link";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SessionView } from "@/app/pallets/session-view";
import { demoViewer } from "@/lib/backend/viewer";

export const metadata: Metadata = { title: "Session" };

export default function DemoSessionPage({ params }: PageProps<"/demo/pallets/session/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/demo" className="text-sm text-zinc-500 underline">
        All pallets
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading the session…</p>}>
        <Session params={params} />
      </Suspense>
    </main>
  );
}

async function Session({ params }: { params: PageProps<"/demo/pallets/session/[id]">["params"] }) {
  const { id } = await params;
  // The demo reads no cookies, so nothing else marks this as request-time: without this, Next.js prerenders it and the
  // database client's request ids (crypto.randomUUID) fail the read, which shows as "not found".
  await io();
  const viewer = demoViewer();
  if (!viewer) notFound();
  return <SessionView viewer={viewer} id={id} />;
}
