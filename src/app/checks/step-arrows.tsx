"use client";

/**
 * Arrows to the pallet's photo before and after this one, in the order its page lists them; the left and right
 * arrow keys do the same, except while typing in a field or with a picture open large.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export interface Step {
  href: string;
  label: string;
}

const ARROW = "flex min-w-0 items-center gap-2 rounded border border-hairline px-3 py-2 transition hover:border-white/25";

export function StepArrows({ prev, next, at, total }: { prev: Step | null; next: Step | null; at: number; total: number }) {
  const router = useRouter();
  const prevHref = prev?.href ?? null;
  const nextHref = next?.href ?? null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // Not while a picture is open large over the page: the keys would change the page behind it.
      if (document.querySelector("dialog[open]")) return;
      const to = e.key === "ArrowLeft" ? prevHref : e.key === "ArrowRight" ? nextHref : null;
      if (!to) return;
      e.preventDefault();
      router.push(to, { scroll: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prevHref, nextHref, router]);

  return (
    <nav aria-label="Photos of this pallet" className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-sm">
      {prev ? (
        <Link href={prev.href} scroll={false} rel="prev" className={`${ARROW} justify-self-start`} aria-label={`Previous photo: ${prev.label}`}>
          <span aria-hidden className="text-lg leading-none">←</span>
          <span className="truncate">{prev.label}</span>
        </Link>
      ) : (
        <span />
      )}
      <span className="text-center tabular-nums text-zinc-500">
        Photo {at} of {total}
      </span>
      {next ? (
        <Link href={next.href} scroll={false} rel="next" className={`${ARROW} justify-self-end`} aria-label={`Next photo: ${next.label}`}>
          <span className="truncate">{next.label}</span>
          <span aria-hidden className="text-lg leading-none">→</span>
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
