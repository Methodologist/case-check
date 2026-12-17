"use client";

import { useState } from "react";

/** "Email this report now": sends the last N hours to everyone with reports on. */
export function SendReport({ hours }: { hours: number | null }) {
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (hours === null) return null;

  async function send() {
    setBusy(true);
    setState(null);
    try {
      const res = await fetch("/api/v1/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hours, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      const b = (await res.json().catch(() => ({}))) as { status?: string; recipients?: string[]; error?: string };
      setState(
        b.status === "sent"
          ? `Sent to ${b.recipients?.length ?? 0} ${b.recipients?.length === 1 ? "person" : "people"}.`
          : b.status === "none"
            ? "No one has reports on yet: add them in settings."
            : `Not sent: ${b.error ?? `the server answered ${res.status}`}`,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="ml-auto flex items-center gap-2">
      {state && (
        <span role="status" className="text-zinc-600 dark:text-zinc-400">
          {state}
        </span>
      )}
      <button
        type="button"
        onClick={() => void send()}
        disabled={busy}
        className="rounded-md bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50"
      >
        {busy ? "Sending…" : "Email this report"}
      </button>
    </span>
  );
}
