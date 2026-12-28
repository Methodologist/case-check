import type { Metadata } from "next";
import Link from "next/link";
import { LineStory } from "@/components/line-story";

export const metadata: Metadata = {
  title: "On a real line",
  description: "Follow one pallet through a typical robot palletizing line, with the two cameras that would take the phone's place.",
};

export default function LinePage() {
  return (
    <main className="flex w-full flex-1 flex-col">
      <LineStory />

      <section className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-10">
        <p className="max-w-3xl text-sm text-zinc-500">
          A typical layout, not any particular plant: a line may have one pallet station, a turntable wrapper, or fixed side cameras in
          place of the boom. Everything not in blue is what a line like this usually has already.
        </p>
        <p className="text-sm">
          <Link href="/how-it-works" className="underline">
            Back to how it works
          </Link>
        </p>
      </section>
    </main>
  );
}
