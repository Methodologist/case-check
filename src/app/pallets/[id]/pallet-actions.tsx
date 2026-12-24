"use client";

/**
 * Archive, restore or delete one pallet. Archiving keeps everything but leaves the pallet out of the
 * pallet list, the camera page's picker and the problem map. Deleting removes the pallet, its checks
 * and their photos for good, so the word "delete" has to be typed first.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DELETE_WORD, deleteConfirmed } from "@/lib/checks/pallets";

export function PalletActions({ id, label, archived, checks }: { id: string; label: string; archived: boolean; checks: number }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "PATCH" | "DELETE", body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pallets/${id}`, {
        method,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(out.error ?? `The server answered ${res.status}.`);
      if (method === "DELETE") router.push("/pallets");
      else router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const button = "rounded-md border border-zinc-300 px-3 py-1 text-sm disabled:opacity-50 dark:border-zinc-700";
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void send("PATCH", { archived: !archived, ...(archived ? {} : { closed: true }) })} className={button}>
          {archived ? "Restore" : "Archive"}
        </button>
        {!confirming && (
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={`${button} text-critical`}>
            Delete…
          </button>
        )}
      </div>
      {confirming && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy && deleteConfirmed(typed)) void send("DELETE");
          }}
          className="flex flex-col gap-2 rounded-md border border-critical p-3"
        >
          <p>
            Delete <strong>{label}</strong>
            {checks ? ` and its ${checks} check${checks === 1 ? "" : "s"} with their photos` : ""}? This can&apos;t be undone.
          </p>
          <label htmlFor="delete-word">
            Type <strong>{DELETE_WORD}</strong> to confirm
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="delete-word"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="w-36 rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-base dark:border-zinc-700"
            />
            <button type="submit" disabled={busy || !deleteConfirmed(typed)} className="rounded-md bg-critical px-3 py-1 font-medium text-white disabled:opacity-50">
              {busy ? "Deleting…" : "Delete for good"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setTyped("");
              }}
              className="text-zinc-400 underline"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {!archived && !confirming && (
        <p className="text-zinc-500">Archive keeps the photos but leaves this pallet out of the list, the camera page and the problem map.</p>
      )}
      {error && <p className="text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}
