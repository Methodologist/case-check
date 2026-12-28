import type { Metadata } from "next";
import Link from "next/link";

/** The read-only demo: kept out of search results, and marked on every page as a demo nothing can change. */
export const metadata: Metadata = {
  title: { default: "Demo", template: "%s · Demo · Case check" },
  robots: { index: false, follow: false },
};

export default function DemoLayout({ children }: LayoutProps<"/demo">) {
  return (
    <>
      <aside aria-label="About this demo" className="border-b border-hairline bg-[#1F4E79]/25">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-2.5 text-sm">
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-sky-300">The problem</span>
            <span className="text-zinc-100">
              A crushed or shifted case gets stacked into a pallet and shipped, and the line&apos;s reject count can&apos;t say which case,
              why, or what it looked like.
            </span>
          </p>
          <p className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-sky-300">This demo</span>
            <span className="text-zinc-300">Real pallets, every layer and side photographed and judged, each result kept with its photo. Read-only.</span>
            <Link href="/how-it-works" className="text-zinc-400 underline">
              How it works
            </Link>
          </p>
        </div>
      </aside>
      {children}
    </>
  );
}
