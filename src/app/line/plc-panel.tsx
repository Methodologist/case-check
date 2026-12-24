"use client";

import Link from "next/link";
import { ACTION_TEXT, type Phase, type PlcSim } from "@/lib/plc/handshake";
import { PROTOCOL_NAMES, type PlcProfile, TAG_INFO, TAG_ROLES } from "@/lib/plc/profile";

const PHASE: Record<Phase, { text: string; tone: string }> = {
  idle: { text: "Ready", tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  trigger: { text: "Handshake", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  busy: { text: "Handshake", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  done: { text: "Handshake", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  ack: { text: "Handshake", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  fault: { text: "Fault", tone: "bg-red-500/15 text-red-700 dark:text-red-300" },
};

const SIGNAL_TONE = { PASS: "text-emerald-600 dark:text-emerald-400", HOLD: "text-amber-600 dark:text-amber-400", REJECT: "text-red-600 dark:text-red-400" };

function clock(ms: number): string {
  const d = new Date(ms);
  return `${d.toLocaleTimeString([], { hour12: false })}.${Math.floor(d.getMilliseconds() / 100)}`;
}

/** The simulated PLC beside the stack light: its tags as a controls engineer would watch them, and each step of the handshake. */
export function PlcPanel({
  line,
  profile,
  sim,
  unplugged,
  onUnplug,
}: {
  line: string;
  profile: PlcProfile;
  sim: PlcSim;
  unplugged: boolean;
  onUnplug: (pulled: boolean) => void;
}) {
  const phase = PHASE[sim.phase];
  const last = sim.last;
  return (
    <section aria-labelledby="plc" className="panel flex min-w-0 flex-col gap-4 p-5">
      <header className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <h2 id="plc" className="text-lg font-semibold tracking-tight">
            Simulated PLC · {line}
          </h2>
          <span role="status" className={`rounded-full px-2.5 py-0.5 text-sm font-medium ${phase.tone}`}>
            {phase.text}
          </span>
        </div>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {profile.controller} at {profile.address}, slot {profile.slot} · {PROTOCOL_NAMES[profile.protocol]}
        </p>
      </header>

      {sim.fault && (
        <p role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          Fault: {sim.fault}. The line is held until the camera is back.
        </p>
      )}

      <p className="text-sm">
        {last ? (
          <>
            Last result: <span className={`font-semibold ${SIGNAL_TONE[last.job.signal]}`}>{last.job.signal}</span> ({profile.codes[last.job.signal]}) on a{" "}
            {last.job.kind} check: {ACTION_TEXT[last.action]}.
          </>
        ) : (
          <span className="text-zinc-500">Waiting for the next photo saved on {line}.</span>
        )}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-zinc-500">
              <th className="py-1 pr-3 font-medium">Tag</th>
              <th className="py-1 pr-3 font-medium">Type</th>
              <th className="py-1 pr-3 font-medium">Written by</th>
              <th className="py-1 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {TAG_ROLES.map((role) => {
              const info = TAG_INFO[role];
              const value = sim.tags[role];
              const on = typeof value === "boolean" ? value : role === "result" && value !== 0;
              return (
                <tr key={role} title={info.meaning} className={on && role !== "heartbeat" ? "bg-sky-500/10" : ""}>
                  <td className="py-1.5 pr-3 font-mono text-xs">{profile.tags[role]}</td>
                  <td className="py-1.5 pr-3 text-zinc-500">{info.type}</td>
                  <td className="py-1.5 pr-3 text-zinc-600 dark:text-zinc-400">{info.writer}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{typeof value === "boolean" ? (value ? "1" : "0") : value}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium">Handshake log</h3>
        {sim.log.length === 0 ? (
          <p className="text-sm text-zinc-500">Nothing yet.</p>
        ) : (
          <ol className="max-h-64 overflow-y-auto font-mono text-xs leading-relaxed">
            {sim.log.map((e, i) => (
              <li key={`${e.at}-${i}`} className="flex gap-2">
                <span className="shrink-0 text-zinc-500">{clock(e.at)}</span>
                <span className={`w-12 shrink-0 ${e.who === "PLC" ? "text-sky-600 dark:text-sky-400" : "text-violet-600 dark:text-violet-400"}`}>{e.who}</span>
                <span className="min-w-0">{e.text}</span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" onClick={() => onUnplug(!unplugged)} className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700">
          {unplugged ? "Reconnect the camera" : "Simulate a lost camera connection"}
        </button>
        <Link href="/settings#lines" className="underline">
          Change the profile
        </Link>
      </div>
      <p className="text-xs text-zinc-500">
        Simulated: nothing here talks to real equipment. In a real cell the PLC&apos;s trigger starts the photo; here each photo saved on {line} starts the
        handshake, so the whole exchange can be watched.
      </p>
    </section>
  );
}
