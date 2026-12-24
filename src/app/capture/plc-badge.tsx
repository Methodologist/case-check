"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ACTION_TEXT, actionFor } from "@/lib/plc/handshake";
import type { LineProfile, ResultSignal } from "@/lib/plc/profile";
import type { CheckKind } from "@/lib/results/types";

/** The signed-in user's line profiles, read once. None when signed out or if they can't be read. */
export function useLineProfiles(signedIn: boolean): LineProfile[] {
  const [lines, setLines] = useState<LineProfile[]>([]);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    fetch("/api/lines", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { lines: [] }))
      .then((body: { lines?: LineProfile[] }) => {
        if (live) setLines(body.lines ?? []);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [signedIn]);
  return signedIn ? lines : [];
}

/**
 * Which line's PLC the photos go to, and what the newest one would write to it: the result code and
 * what the PLC does with it. The full handshake runs on the line screen.
 */
export function PlcBadge({ line, kind, signal }: { line: LineProfile; kind: CheckKind | null; signal: ResultSignal | null }) {
  const p = line.plc;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-hairline px-3 py-2 text-sm">
      <span className="font-medium">PLC · {line.line}</span>
      <span className="text-zinc-500">
        {p.controller}, simulated
      </span>
      {signal && kind ? (
        <span>
          <code className="text-xs">{p.tags.result}</code> = {p.codes[signal]} ({signal}): {ACTION_TEXT[actionFor(kind, signal)]}
        </span>
      ) : (
        <span className="text-zinc-500">waiting for a result</span>
      )}
      <Link href={`/line?line=${encodeURIComponent(line.line)}`} target="_blank" className="ml-auto underline">
        Watch the handshake
      </Link>
    </p>
  );
}
