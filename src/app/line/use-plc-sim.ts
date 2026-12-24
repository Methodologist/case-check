"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { beat, newResult, type PlcSim, startSim, tick } from "@/lib/plc/handshake";
import type { PlcProfile } from "@/lib/plc/profile";
import type { LineSignal } from "@/lib/records/export";

const TICK_MS = 100;
const BEAT_MS = 1000;

/**
 * Runs a line's simulated PLC beside the line signal. Every result saved for the line after the
 * screen opened starts one handshake (handshake.ts). The camera's heartbeat counts up each second
 * while the signal is being read, so if the server can't be reached, or the connection is "pulled"
 * on purpose, the PLC's watchdog faults and holds the line.
 *
 * `onPoll` is called with each answer from /api/v1/signal; nothing that was already there when the
 * screen opened is replayed.
 */
export function usePlcSim(profile: PlcProfile | null) {
  // since 0 marks "not started": the first tick starts it at the real time.
  const [sim, setSim] = useState<PlcSim>(() => startSim(0));
  const [unplugged, setUnplugged] = useState(false);
  const link = useRef({ reached: false, unplugged: false });
  const seen = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    link.current.unplugged = unplugged;
  }, [unplugged]);

  useEffect(() => {
    if (!profile) return;
    const ticker = setInterval(() => {
      const now = Date.now();
      setSim((s) => (s.since === 0 ? startSim(now) : tick(s, now, profile)));
    }, TICK_MS);
    const heart = setInterval(() => {
      if (!link.current.reached || link.current.unplugged) return;
      const now = Date.now();
      setSim((s) => (s.since === 0 ? s : beat(s, now, profile)));
    }, BEAT_MS);
    return () => {
      clearInterval(ticker);
      clearInterval(heart);
    };
  }, [profile]);

  const onPoll = useCallback(
    (signal: LineSignal | null, ok: boolean) => {
      link.current.reached = ok;
      if (!profile || !ok || !signal) return;
      const c = signal.check;
      if (seen.current === undefined) {
        seen.current = c?.id ?? null;
        return;
      }
      if (!c || c.id === seen.current || signal.signal === "IDLE") return;
      seen.current = c.id;
      const job = { checkId: c.id, kind: c.kind, signal: signal.signal, layer: c.layer };
      const now = Date.now();
      setSim((s) => newResult(s.since === 0 ? startSim(now) : s, job, now, profile));
    },
    [profile],
  );

  return { sim, unplugged, setUnplugged, onPoll };
}
