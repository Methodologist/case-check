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
        <p className="mx-auto flex w-full max-w-6xl flex-wrap items-baseline gap-x-3 px-4 py-2 text-sm">
          <span className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-sky-300">Demo</span>
          <span className="text-zinc-300">Real pallets, every photo judged. Read-only.</span>
          <Link href="/how-it-works" className="text-zinc-400 underline">
            How it works
          </Link>
        </p>
      </aside>
      {children}
    </>
  );
}
