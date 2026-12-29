"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { isDemoPath } from "@/lib/demo-paths";

type Item = { href: string; label: string };

/** The top bar's links; the page you are on (when known) is marked with a bar under it and aria-current. */
export function NavItems({ items, path = null }: { items: readonly Item[]; path?: string | null }) {
  return items.map((n) => {
    const on = path !== null && (path === n.href || path.startsWith(`${n.href}/`));
    return (
      <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined} className="nav-link">
        {n.label}
      </Link>
    );
  });
}

/** In the read-only demo, only what a visitor can open there. */
const DEMO_NAV: readonly Item[] = [
  { href: "/demo", label: "Pallets" },
  { href: "/how-it-works", label: "How it works" },
];

/** The links with the current page marked: reads the URL, so it sits in a Suspense with NavItems as its fallback. */
export function NavLinks({ items }: { items: readonly Item[] }) {
  const path = usePathname();
  // On a phone the row of links swipes sideways: bring the current page's link into view.
  useEffect(() => {
    const on = document.querySelector<HTMLElement>(".nav-scroll [aria-current='page']");
    const row = on?.parentElement;
    if (!on || !row || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2;
  }, [path]);
  return <NavItems items={isDemoPath(path) ? DEMO_NAV : items} path={path} />;
}
