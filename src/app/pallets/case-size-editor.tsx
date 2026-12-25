"use client";

/**
 * The size of a saved pallet's cases, in whole millimetres, and a small form to set it. The 3D view takes the cases'
 * real shape from it, so it doesn't depend on how the side photos were taken. Saving applies to every session of that
 * pallet name, and new sessions keep it.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CASE_MM, caseSizeInput, caseSizeLabel } from "@/lib/checks/pallets";
import type { CaseSize } from "@/lib/records/types";

const field = "w-20 border border-zinc-300 bg-transparent px-2 py-0.5 text-base dark:border-zinc-700";

interface Props {
  /** Any session of the saved pallet. */
  id: string;
  name: string;
  caseSize: CaseSize | null;
}

export function CaseSizeEditor({ id, name, caseSize }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [length, setLength] = useState("");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Decimals are fine to type (a size converted from inches, say): saved to the nearest whole millimetre.
  const whole = (v: string) => (v.trim() === "" ? NaN : Math.round(Number(v)));
  const typed = caseSizeInput.safeParse({ lengthMm: whole(length), widthMm: whole(width), heightMm: whole(height) });
  const rounded = [length, width, height].some((v) => v.trim() !== "" && Number.isFinite(Number(v)) && !Number.isInteger(Number(v)));

  async function save(value: CaseSize | null) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pallets/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ caseSize: value }) });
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
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="text-zinc-500">Case size:</span>
        <span>{caseSize ? caseSizeLabel(caseSize) : "not set, so the height is measured from the side photos or guessed"}</span>
        <button
          type="button"
          aria-label={`${caseSize ? "Change" : "Set"} the case size of ${name}`}
          onClick={() => {
            setLength(caseSize ? String(caseSize.lengthMm) : "");
            setWidth(caseSize ? String(caseSize.widthMm) : "");
            setHeight(caseSize ? String(caseSize.heightMm) : "");
            setError(null);
            setEditing(true);
          }}
          className="underline"
        >
          {caseSize ? "Change" : "Set case size"}
        </button>
      </p>
    );
  }
  return (
    <form
      className="flex max-w-[calc(100vw-4rem)] flex-wrap items-center gap-2 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed.success) void save(typed.data);
      }}
    >
      {(
        [
          ["Length", length, setLength],
          ["Width", width, setWidth],
          ["Height", height, setHeight],
        ] as const
      ).map(([text, value, set], i) => (
        <label key={text} className="flex items-center gap-1">
          {text}
          <input
            type="number"
            inputMode="decimal"
            min={CASE_MM.min}
            max={CASE_MM.max}
            step="any"
            required
            autoFocus={i === 0}
            value={value}
            onChange={(e) => set(e.target.value)}
            className={field}
          />
          mm
        </label>
      ))}
      <button type="submit" disabled={busy || !typed.success} className="bg-foreground px-3 py-0.5 font-medium text-background disabled:opacity-50">
        Save case size
      </button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)} className="text-zinc-500 underline">
        Cancel
      </button>
      {caseSize && (
        <button type="button" disabled={busy} onClick={() => void save(null)} className="text-zinc-500 underline">
          Clear
        </button>
      )}
      {error && (
        <span role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </span>
      )}
      <p className="basis-full text-zinc-500">
        Millimetres, as each case sits on the pallet: height is the side standing up. If the photos show the cases standing another way, the note under
        the 3D view says which order to type. For every session of {name}.
        {rounded && typed.success ? ` Saved to the nearest millimetre: ${caseSizeLabel(typed.data)}.` : ""}
      </p>
    </form>
  );
}
