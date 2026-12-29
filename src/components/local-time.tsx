"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

function format(iso: string, withDate: boolean, timeZone?: string): string {
  return new Date(iso).toLocaleString(undefined, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    // A date and time names its zone, so the server's UTC text and the browser's local text are about as wide:
    // the line doesn't rewrap (and the page jump) when the browser swaps one for the other.
    ...(withDate ? { month: "short", day: "numeric", timeZoneName: "short" } : {}),
  });
}

/**
 * A time shown in the viewer's own time zone. The server doesn't know that zone, so it renders
 * UTC and the browser swaps in local time once the page is running.
 */
export function LocalTime({ iso, withDate = false }: { iso: string; withDate?: boolean }) {
  const text = useSyncExternalStore(
    noSubscribe,
    () => format(iso, withDate),
    () => (withDate ? format(iso, true, "UTC") : `${format(iso, false, "UTC")} UTC`),
  );
  return (
    <time dateTime={iso} className="tabular-nums">
      {text}
    </time>
  );
}
