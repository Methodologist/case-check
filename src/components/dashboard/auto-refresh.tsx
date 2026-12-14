"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

/**
 * Re-fetches the page's data every few seconds while the tab is visible, and shows when it last
 * did. The page keeps showing the previous numbers while new ones load, so nothing jumps.
 */
export function AutoRefresh({ everyMs = 15_000, renderedAt }: { everyMs?: number; renderedAt: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const tick = () => {
      if (document.visibilityState === "visible") startTransition(() => router.refresh());
    };
    const id = setInterval(tick, everyMs);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [everyMs, paused, router]);

  const time = new Date(renderedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <button
      type="button"
      onClick={() => setPaused((p) => !p)}
      className="flex items-center gap-2 rounded-full border border-hairline bg-surface/60 px-3 py-1.5 text-xs text-zinc-300 hover:bg-white/5"
      aria-pressed={paused}
      title={paused ? "Resume live updates" : "Pause live updates"}
    >
      <span aria-hidden className={`size-2 rounded-full ${paused ? "bg-zinc-500" : "live-dot bg-good"}`} />
      <span className="font-medium">{paused ? "Paused" : pending ? "Updating…" : "Live"}</span>
      <span className="text-muted tabular-nums" suppressHydrationWarning>
        updated {time}
      </span>
    </button>
  );
}
