import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getSignedIn } from "@/lib/backend/server";
import { LineLight } from "./line-light";

export const metadata: Metadata = { title: "Line signal" };

export default function LinePage({ searchParams }: PageProps<"/line">) {
  return (
    <main className="flex w-full flex-1 flex-col gap-4 px-4 py-6">
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <SignedInOnly searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function SignedInOnly({ searchParams }: { searchParams: PageProps<"/line">["searchParams"] }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const user = await getSignedIn();
  if (!user) {
    return (
      <p>
        <Link href="/login?next=/line" className="underline">
          Sign in
        </Link>{" "}
        to show the line signal.
      </p>
    );
  }
  const pallet = one(sp.pallet)?.slice(0, 100) ?? null;
  const maxAge = Math.min(3600, Math.max(5, Number(one(sp.maxAge)) || 120));
  return <LineLight pallet={pallet} maxAge={maxAge} />;
}
