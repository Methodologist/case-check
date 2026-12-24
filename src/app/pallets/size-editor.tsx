"use client";

/**
 * A saved pallet's size, length by width by height in cases, and a small form to set it. Saving applies to
 * every session of that pallet name.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fullSizeInput, MAX_ACROSS, MAX_LAYERS, sizeLabel } from "@/lib/checks/pallets";
import type { PalletSize } from "@/lib/records/types";

const field = "w-14 rounded border border-zinc-300 bg-transparent px-2 py-0.5 text-base dark:border-zinc-700";

interface Props {
  /** Any session of the saved pallet. */
  id: string;
  name: string;
  size: PalletSize | null;
  layers: number | null;
  /** The length and width were read from its photos, not set. */
  fromPhotos: boolean;
}

export function SizeEditor({ id, name, size, layers, fromPhotos }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [high, setHigh] = useState("");
  const [wide, setWide] = useState("");
  const [deep, setDeep] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typed = fullSizeInput.safeParse({ layers: Number(high), wide: Number(wide), deep: Number(deep) });

  async function save() {
    if (!typed.success) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pallets/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ size: typed.data }) });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(out.error ?? `The server answered ${res.status}.`);
      setEditing(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-2 font-normal">
        <span>{size
            ? `${sizeLabel(size, layers)}${fromPhotos ? " (length and width read from photos)" : ""}`
            : `${layers ? `${layers} high, ` : ""}length and width not set`}</span>
        <button
          type="button"
          aria-label={`${size ? "Change" : "Set"} the size of ${name}`}
          onClick={() => {
            setHigh(layers ? String(layers) : "");
            setWide(size ? String(size.wide) : "");
            setDeep(size ? String(size.deep) : "");
            setError(null);
            setEditing(true);
          }}
          className="text-sm underline"
        >
          {size ? "Change" : "Set size"}
        </button>
      </span>
    );
  }
  return (
    <form
      className="flex max-w-[calc(100vw-4rem)] flex-wrap items-center gap-2 text-sm font-normal"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {(
        [
          ["Length", wide, setWide, MAX_ACROSS],
          ["Width", deep, setDeep, MAX_ACROSS],
          ["Height", high, setHigh, MAX_LAYERS],
        ] as const
      ).map(([text, value, set, max], i) => (
        <label key={text} className="flex items-center gap-1">
          {text}
          <input type="number" inputMode="numeric" min={1} max={max} required autoFocus={i === 0} value={value} onChange={(e) => set(e.target.value)} className={field} />
        </label>
      ))}
      <button type="submit" disabled={busy || !typed.success} className="rounded-md bg-foreground px-3 py-0.5 font-medium text-background disabled:opacity-50">
        Save size
      </button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)} className="text-zinc-500 underline">
        Cancel
      </button>
      {error && (
        <span role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
      <p className="basis-full text-zinc-500">In cases: length across the front, width front to back, height in layers.</p>
    </form>
  );
}
