"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { LineSignal, Signal } from "@/lib/records/export";

const POLL_MS = 2000;

const LOOK: Record<Signal, { bg: string; note: string }> = {
  PASS: { bg: "bg-good text-black", note: "Carry on" },
  HOLD: { bg: "bg-amber-400 text-black", note: "A person should look before it moves on" },
  REJECT: { bg: "bg-critical text-white", note: "Take it off the line" },
  IDLE: { bg: "bg-zinc-800 text-zinc-300", note: "Nothing checked recently" },
};

/**
 * A stack light for a screen beside the line: polls /api/v1/signal every two seconds and shows
 * the newest check's PASS, HOLD or REJECT. A PLC or gate would read the same endpoint with a key.
 */
export function LineLight({ pallet, maxAge }: { pallet: string | null; maxAge: number }) {
  const [signal, setSignal] = useState<LineSignal | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const qs = new URLSearchParams({ maxAge: String(maxAge), ...(pallet ? { pallet } : {}) });
    async function poll() {
      try {
        const res = await fetch(`/api/v1/signal?${qs}`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
        setSignal(body as LineSignal);
        setError(null);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "No answer from the server.");
      } finally {
        if (live) timer = setTimeout(poll, POLL_MS);
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pallet, maxAge]);

  const s = signal?.signal ?? "IDLE";
  const look = LOOK[s];
  return (
    <>
      <div role="status" aria-live="assertive" className={`flex min-h-[60vh] flex-1 flex-col items-center justify-center gap-4 rounded-2xl p-8 text-center ${look.bg}`}>
        <p className="text-[clamp(4rem,18vw,14rem)] font-black leading-none tracking-tight">{s}</p>
        <p className="text-xl">{look.note}</p>
        {signal?.check && signal.check.reasons.length > 0 && (
          <ul className="text-lg">
            {signal.check.reasons.slice(0, 3).map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        )}
      </div>
      <p className="flex flex-wrap gap-x-4 text-sm text-zinc-500">
        <span>{pallet ? `Pallet ${pallet}` : "All checks"}</span>
        {signal?.check && (
          <>
            <span>
              {signal.check.kind} check, {signal.ageSeconds}s ago
            </span>
            <Link href={`/checks/${signal.check.id}`} className="underline">
              Open it
            </Link>
          </>
        )}
        <span>Idle after {maxAge}s with nothing new.</span>
        {error && <span className="text-red-400">Not updating: {error}</span>}
      </p>
    </>
  );
}
