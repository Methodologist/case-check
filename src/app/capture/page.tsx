import type { Metadata } from "next";
import { CaptureClient } from "./capture-client";

export const metadata: Metadata = { title: "Camera" };

export default function CapturePage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex max-w-3xl flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Camera</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Pick a pallet, then take each step&apos;s photo. Each one is checked here on the phone and, when you&apos;re signed in, saved to
          the pallet.
        </p>
      </header>
      <CaptureClient />
    </main>
  );
}
