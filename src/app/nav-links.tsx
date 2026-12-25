"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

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

/** The links with the current page marked: reads the URL, so it sits in a Suspense with NavItems as its fallback. */
export function NavLinks({ items }: { items: readonly Item[] }) {
  return <NavItems items={items} path={usePathname()} />;
}
