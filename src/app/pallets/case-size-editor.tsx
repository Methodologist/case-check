"use client";

/**
 * The size of a saved pallet's cases, in whole millimetres, and a small form to set it. The 3D view takes the cases'
 * real shape from it, so it doesn't depend on how the side photos were taken. Saving applies to every session of that
 * pallet name, and new sessions keep it.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { caseSizeLabel, typedCaseSize } from "@/lib/checks/pallets";
import type { CaseSize } from "@/lib/records/types";
import { CaseSizeFields, type CaseSizeText, EMPTY_CASE_SIZE } from "./case-size-fields";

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
  const [text, setText] = useState<CaseSizeText>(EMPTY_CASE_SIZE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Decimals are fine to type (a size converted from inches, say): saved to the nearest whole millimetre.
  const { size: typed, rounded } = typedCaseSize(text.length, text.width, text.height);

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
            setText(caseSize ? { length: String(caseSize.lengthMm), width: String(caseSize.widthMm), height: String(caseSize.heightMm) } : EMPTY_CASE_SIZE);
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
        if (typed) void save(typed);
      }}
    >
      <CaseSizeFields value={text} onChange={setText} autoFocus className={field} />
      <button type="submit" disabled={busy || !typed} className="bg-foreground px-3 py-0.5 font-medium text-background disabled:opacity-50">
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
        {rounded && typed ? ` Saved to the nearest millimetre: ${caseSizeLabel(typed)}.` : ""}
      </p>
    </form>
  );
}
