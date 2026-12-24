import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { getSignedIn } from "@/lib/backend/server";
import { LINE_PROFILE_COLUMNS, type LineProfile, sameLine, toLineProfile } from "@/lib/plc/profile";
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
  const line = one(sp.line)?.trim().slice(0, 60) || null;
  const maxAge = Math.min(3600, Math.max(5, Number(one(sp.maxAge)) || 120));
  // The line's PLC profile, if it has one: its simulated PLC runs beside the light.
  let profile: LineProfile | null = null;
  if (line) {
    const { data } = await user.db.from("line_profiles").select(LINE_PROFILE_COLUMNS).limit(100);
    profile = (data ?? []).map(toLineProfile).find((l) => l !== null && sameLine(l.line, line)) ?? null;
  }
  return <LineLight pallet={line ? null : pallet} line={profile?.line ?? line} profile={profile?.plc ?? null} maxAge={maxAge} />;
}
