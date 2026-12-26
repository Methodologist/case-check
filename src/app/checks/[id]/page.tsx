import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ownerViewer } from "@/lib/backend/viewer";
import { isUuid } from "@/lib/records/db-source";
import { CheckView } from "../check-view";

export const metadata: Metadata = { title: "Saved check" };

export default function SavedCheckPage({ params, searchParams }: PageProps<"/checks/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Detail params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Detail({ params, searchParams }: Pick<PageProps<"/checks/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const { from } = await searchParams;
  if (!isUuid(id)) notFound();
  const viewer = await ownerViewer();
  if (!viewer) {
    return (
      <p>
        <Link href={`/login?next=/checks/${id}`} className="underline">
          Sign in
        </Link>{" "}
        to see this check.
      </p>
    );
  }
  return <CheckView viewer={viewer} id={id} from={from} />;
}
