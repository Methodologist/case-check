import type { Metadata } from "next";
import { io } from "next/cache";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CheckView } from "@/app/checks/check-view";
import { demoViewer } from "@/lib/backend/viewer";

export const metadata: Metadata = { title: "Check" };

export default function DemoCheckPage({ params, searchParams }: PageProps<"/demo/checks/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Detail({ params, searchParams }: Pick<PageProps<"/demo/checks/[id]">, "params" | "searchParams">) {
  const [{ id }, { from }] = await Promise.all([params, searchParams]);
  // The demo reads no cookies, so nothing else marks this as request-time: without this, Next.js prerenders it and the
  // database client's request ids (crypto.randomUUID) fail the read, which shows as "not found".
  await io();
  const viewer = demoViewer();
  if (!viewer) notFound();
  return <CheckView viewer={viewer} id={id} from={from} />;
}
