"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { withFrom } from "@/lib/back-link";
import type { PlcProfile } from "@/lib/plc/profile";
import type { LineSignal, Signal } from "@/lib/records/export";
import { PlcPanel } from "./plc-panel";
import { usePlcSim } from "./use-plc-sim";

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
 * For a line with a PLC profile, its simulated PLC runs the handshake beside the light.
 */
export function LineLight({ pallet, line, profile, maxAge }: { pallet: string | null; line: string | null; profile: PlcProfile | null; maxAge: number }) {
  const [signal, setSignal] = useState<LineSignal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plc = usePlcSim(line ? profile : null);
  const { onPoll } = plc;

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const qs = new URLSearchParams({ maxAge: String(maxAge), ...(pallet ? { pallet } : {}), ...(line ? { line } : {}) });
    async function poll() {
      try {
        const res = await fetch(`/api/v1/signal?${qs}`, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
        setSignal(body as LineSignal);
        setError(null);
        onPoll(body as LineSignal, true);
      } catch (e) {
        if (!live) return;
        setError(e instanceof Error ? e.message : "No answer from the server.");
        onPoll(null, false);
      } finally {
        if (live) timer = setTimeout(poll, POLL_MS);
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pallet, line, maxAge, onPoll]);

  const s = signal?.signal ?? "IDLE";
  const look = LOOK[s];
  const light = (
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
  );
  const back = line ? `/line?line=${encodeURIComponent(line)}` : "/line";
  return (
    <>
      {line && profile ? (
        <div className="grid flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
          {light}
          <PlcPanel line={line} profile={profile} sim={plc.sim} unplugged={plc.unplugged} onUnplug={plc.setUnplugged} />
        </div>
      ) : (
        light
      )}
      {line && !profile && (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {line} has no PLC profile yet.{" "}
          <Link href="/settings#lines" className="underline">
            Add one in Settings
          </Link>{" "}
          to watch a simulated PLC take each result.
        </p>
      )}
      <p className="flex flex-wrap gap-x-4 text-sm text-zinc-500">
        <span>{pallet ? `Pallet ${pallet}` : line ? line : "All checks"}</span>
        {signal?.check && (
          <>
            <span>
              {signal.check.kind} check, {signal.ageSeconds}s ago
            </span>
            <Link href={withFrom(`/checks/${signal.check.id}`, back)} className="underline">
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
