"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { defaultLabel, FLOW_LABEL } from "@/lib/checks/pallets";
import type { Flow, LinePallet } from "@/lib/records/types";
import { stageOf } from "@/lib/records/types";
import type { CheckKind } from "@/lib/results/types";

/** Remembered on this device, so a mounted phone keeps its pallet across reloads. */
const STORE_KEY = "case-check.pallet";

/**
 * Which pallet new photos belong to: none, one already open, or a new one (built or broken down).
 * Only offered when signed in, since pallets are saved with the checks.
 */
export function PalletPicker({
  signedIn,
  kind,
  pallet,
  onChange,
}: {
  signedIn: boolean;
  kind: CheckKind;
  pallet: LinePallet | null;
  onChange: (p: LinePallet | null) => void;
}) {
  const [pallets, setPallets] = useState<LinePallet[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [flow, setFlow] = useState<Flow>("build");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    fetch("/api/pallets")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`The server answered ${r.status}.`))))
      .then((b: { pallets: LinePallet[] }) => {
        if (!live) return;
        setPallets(b.pallets);
        const remembered = localStorage.getItem(STORE_KEY);
        const found = b.pallets.find((p) => p.id === remembered && !p.finishedAt);
        if (found) onChange(found);
      })
      .catch(() => live && setError("Pallets couldn't be loaded."));
    return () => {
      live = false;
    };
    // Load once when signed in; onChange comes from the parent's state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  function choose(p: LinePallet | null) {
    if (p) localStorage.setItem(STORE_KEY, p.id);
    else localStorage.removeItem(STORE_KEY);
    onChange(p);
  }

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/pallets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: label.trim() || defaultLabel(flow), flow }),
      });
      const body = (await res.json().catch(() => ({}))) as { pallet?: LinePallet; error?: string };
      if (!res.ok || !body.pallet) throw new Error(body.error ?? `The server answered ${res.status}.`);
      setPallets((ps) => [body.pallet!, ...(ps ?? [])]);
      choose(body.pallet);
      setAdding(false);
      setLabel("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The pallet couldn't be started.");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!pallet) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pallets/${pallet.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ closed: true }),
      });
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      setPallets((ps) => ps?.map((p) => (p.id === pallet.id ? { ...p, finishedAt: new Date().toISOString() } : p)) ?? null);
      choose(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The pallet couldn't be finished.");
    } finally {
      setBusy(false);
    }
  }

  if (!signedIn) {
    return (
      <p className="text-sm text-zinc-500">
        <Link href="/login?next=/capture" className="underline">
          Sign in
        </Link>{" "}
        to save checks to a pallet.
      </p>
    );
  }

  const open = (pallets ?? []).filter((p) => !p.finishedAt);
  const field = "rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-1 font-medium">Pallet</legend>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Pallet these photos belong to"
          value={pallet?.id ?? ""}
          onChange={(e) => choose(open.find((p) => p.id === e.target.value) ?? null)}
          className={field}
        >
          <option value="">No pallet</option>
          {open.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} ({FLOW_LABEL[p.flow].toLowerCase()})
            </option>
          ))}
        </select>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className="rounded-md border border-zinc-300 px-3 py-1 dark:border-zinc-700">
            New pallet
          </button>
        )}
        {pallet && !adding && (
          <button type="button" onClick={() => void finish()} disabled={busy} className="rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700">
            Finish {pallet.label}
          </button>
        )}
      </div>
      {adding && (
        <div className="flex flex-wrap items-center gap-2">
          {(["build", "breakdown"] as const).map((f) => (
            <label key={f} className="flex items-center gap-1">
              <input type="radio" name="flow" checked={flow === f} onChange={() => setFlow(f)} />
              {FLOW_LABEL[f]}
            </label>
          ))}
          <input
            aria-label="Pallet label"
            placeholder={defaultLabel(flow)}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            className={`${field} w-36`}
          />
          <button type="button" onClick={() => void start()} disabled={busy} className="rounded-md bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50">
            Start
          </button>
          <button type="button" onClick={() => setAdding(false)} className="text-zinc-500 underline">
            Cancel
          </button>
        </div>
      )}
      <p className="text-zinc-600 dark:text-zinc-400">
        {pallet
          ? `Photos are saved as the ${stageOf(kind, pallet.flow)} of ${pallet.label}.`
          : "Photos are saved on their own. Pick a pallet to build its map, or to check an incoming pallet."}
      </p>
      {error && <p className="text-red-700 dark:text-red-400">{error}</p>}
    </fieldset>
  );
}
