"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { caseSizeLabel, defaultLabel, FLOW_LABEL, nextLabel, savedKey, savedPallets, sessionKey, sessionsOf, sizeLabel, typedCaseSize } from "@/lib/checks/pallets";
import type { CaseSize, Flow, LinePallet, PalletSize } from "@/lib/records/types";
import { CaseSizeFields, type CaseSizeText, EMPTY_CASE_SIZE } from "@/app/pallets/case-size-fields";
import { stageOf } from "@/lib/records/types";
import type { CheckKind } from "@/lib/results/types";
import { DEFAULT_LAYERS, type StepCheck, verification } from "@/lib/records/verification";

const NEW = "__new";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The last pallet used on this device. Coming back to the camera page carries on with it only while it has no photos;
 * otherwise a new session of the same pallet is started, and the last session can be carried on instead (goBack), at
 * its next pallet.
 */
const STORE_KEY = "case-check.pallet";

/** The photos already saved to a pallet's steps (GET /api/pallets/<id>). */
export async function savedSteps(id: string): Promise<StepCheck[]> {
  const res = await fetch(`/api/pallets/${id}`);
  if (!res.ok) throw new Error(`The pallet's photos couldn't be loaded (the server answered ${res.status}).`);
  return ((await res.json()) as { checks: StepCheck[] }).checks;
}

const closeRequest = (closed: boolean) => ({ method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ closed }) });

type NewPallet = {
  label: string;
  flow: Flow;
  layersPlanned: number | null;
  size: PalletSize | null;
  /** Null keeps the case size already set on a saved pallet of the same name. */
  caseSize?: CaseSize | null;
  patternId?: string | null;
  continues?: string;
};

export interface PalletsApi {
  pallets: LinePallet[] | null;
  busy: boolean;
  error: string | null;
  /** Use this pallet for new photos (null: photos are saved on their own). */
  choose: (p: LinePallet | null) => void;
  start: (p: NewPallet) => Promise<LinePallet | null>;
  /**
   * Close the pallet and start the next one like it: same name with a new timestamp, same type, size and
   * layers. It carries on the same session unless a new one is asked for.
   */
  finishAndNext: (p: LinePallet, newSession?: boolean) => Promise<LinePallet | null>;
  /** The pallet set aside when the page started a new session on opening; null once it is picked again or another is. */
  previous: LinePallet | null;
  /** The pallet started in its place. */
  freshId: string | null;
  /** Carry on with the session set aside, at its next pallet; the one started on opening goes if no photo was saved to it. */
  goBack: () => Promise<LinePallet | null>;
  /** Go back to a session: its pallet if no photo is saved to it yet, otherwise the next pallet of that session. */
  carryOn: (p: LinePallet) => Promise<LinePallet | null>;
}

/** The signed-in user's pallets, and starting and finishing them. Shared by the picker and the guided sequence. */
export function usePallets(signedIn: boolean, onChange: (p: LinePallet | null) => void): PalletsApi {
  const [pallets, setPallets] = useState<LinePallet[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previous, setPrevious] = useState<LinePallet | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    (async () => {
      const r = await fetch("/api/pallets");
      if (!r.ok) throw new Error(`The server answered ${r.status}.`);
      const all = ((await r.json()) as { pallets: LinePallet[] }).pallets;
      if (!live) return;
      setPallets(all);
      const last = all.find((p) => p.id === localStorage.getItem(STORE_KEY) && !p.archivedAt);
      if (!last) return;
      const checks = await savedSteps(last.id).catch(() => null);
      if (!live) return;
      // Not known: carry on as before rather than start pallets on a guess.
      if (checks === null) {
        if (!last.finishedAt) onChange(last);
        return;
      }
      // Opened but nothing taken yet: it is still the new pallet.
      if (!last.finishedAt && checks.length === 0) {
        onChange(last);
        return;
      }
      await run(async () => {
        const made = await moveOn(last, all, checks, true);
        setPrevious({ ...last, finishedAt: last.finishedAt ?? (verification(last, checks).complete ? made.startedAt : null) });
        setFreshId(made.id);
      }, "A new session couldn't be started.");
    })().catch(() => live && setError("Pallets couldn't be loaded."));
    return () => {
      live = false;
    };
    // Load once when signed in; onChange comes from the parent's state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  /** The next pallet like `old`: same name with a new timestamp, same type, size and layers. */
  function nextLike(old: LinePallet, all: readonly LinePallet[], newSession: boolean): NewPallet {
    // The saved pallet's size, even if this one was started before it was set.
    const size = old.size ?? savedPallets(all).find((g) => g.key === savedKey(old))?.size ?? null;
    return { label: nextLabel(old.label, old.flow), flow: old.flow, layersPlanned: old.layersPlanned, size, patternId: old.patternId, continues: newSession ? undefined : old.id };
  }

  /**
   * Leave a pallet that has photos and start the next one like it: finished first if every step is taken, as "Finish,
   * start the next" would; left open if part done. New photos never go onto it by themselves.
   */
  async function moveOn(old: LinePallet, all: readonly LinePallet[], checks: readonly StepCheck[], newSession: boolean): Promise<LinePallet> {
    const complete = !old.finishedAt && verification(old, checks).complete;
    if (complete) {
      const res = await fetch(`/api/pallets/${old.id}`, closeRequest(true));
      if (!res.ok) throw new Error(`${old.label} couldn't be finished (the server answered ${res.status}).`);
    }
    const finishedAt = complete ? new Date().toISOString() : old.finishedAt;
    const made = await create(nextLike(old, all, newSession));
    setPallets((ps) => [made, ...(ps ?? []).map((p) => (p.id === old.id ? { ...p, finishedAt } : p))]);
    choose(made);
    return made;
  }

  function choose(p: LinePallet | null) {
    if (p) localStorage.setItem(STORE_KEY, p.id);
    else localStorage.removeItem(STORE_KEY);
    onChange(p);
  }

  async function create(p: NewPallet): Promise<LinePallet> {
    const res = await fetch("/api/pallets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        label: p.label,
        flow: p.flow,
        layersPlanned: p.layersPlanned,
        size: p.size,
        caseSize: p.caseSize ?? null,
        patternId: p.patternId ?? null,
        continues: p.continues ?? null,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { pallet?: LinePallet; error?: string };
    if (!res.ok || !body.pallet) throw new Error(body.error ?? `The server answered ${res.status}.`);
    return body.pallet;
  }

  async function run<T>(fn: () => Promise<T>, failed: string): Promise<T | null> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : failed);
      return null;
    } finally {
      setBusy(false);
    }
  }

  const start = (p: NewPallet) =>
    run(async () => {
      const made = await create(p);
      setPallets((ps) => [made, ...(ps ?? [])]);
      choose(made);
      return made;
    }, "The pallet couldn't be started.");

  const finishAndNext = (old: LinePallet, newSession = false) =>
    run(async () => {
      const res = await fetch(`/api/pallets/${old.id}`, closeRequest(true));
      if (!res.ok) throw new Error(`${old.label} couldn't be finished (the server answered ${res.status}).`);
      const finishedAt = new Date().toISOString();
      setPallets((ps) => ps?.map((p) => (p.id === old.id ? { ...p, finishedAt } : p)) ?? null);
      choose(null);
      const made = await create(nextLike(old, pallets ?? [], newSession));
      setPallets((ps) => [made, ...(ps ?? [])]);
      choose(made);
      return made;
    }, "The next pallet couldn't be started.");

  const carryOn = (p: LinePallet) =>
    run(async () => {
      const checks = await savedSteps(p.id);
      if (!p.finishedAt && checks.length === 0) {
        choose(p);
        return p;
      }
      return moveOn(p, pallets ?? [], checks, false);
    }, "The session couldn't be carried on.");

  const goBack = () =>
    run(async () => {
      if (!previous) return null;
      const made = await moveOn(previous, pallets ?? [], await savedSteps(previous.id), false);
      // The pallet started on opening goes, unless a photo was saved to it meanwhile.
      if (freshId && freshId !== made.id && (await savedSteps(freshId)).length === 0) {
        const res = await fetch(`/api/pallets/${freshId}`, { method: "DELETE" });
        const gone = freshId;
        if (res.ok) setPallets((ps) => ps?.filter((p) => p.id !== gone) ?? null);
      }
      setPrevious(null);
      setFreshId(null);
      return made;
    }, "The earlier session couldn't be carried on.");

  return { pallets, busy, error, choose, start, finishAndNext, previous, freshId, goBack, carryOn };
}

/**
 * Which pallet new photos belong to: none, one already open, or a new one (built or broken down).
 * Only offered when signed in, since pallets are saved with the checks.
 */
export function PalletPicker({
  signedIn,
  kind,
  pallet,
  api,
}: {
  signedIn: boolean;
  kind: CheckKind;
  pallet: LinePallet | null;
  api: PalletsApi;
}) {
  const [adding, setAdding] = useState(false);
  const [flow, setFlow] = useState<Flow>("build");
  const [label, setLabel] = useState("");
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  /** The cases' size as typed, in millimetres: asked for a new pallet, and for a saved one that has none yet. */
  const [caseText, setCaseText] = useState<CaseSizeText>(EMPTY_CASE_SIZE);
  /** A saved pallet picked that has none in progress yet. */
  const [picked, setPicked] = useState<string | null>(null);
  const { pallets, busy, error, choose, start, finishAndNext, previous, freshId, goBack, carryOn } = api;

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

  const saved = savedPallets(pallets ?? []);
  // How many cases long and wide is read from the layer photos; the cases' own size is typed in.
  const { size: caseSize, rounded } = typedCaseSize(caseText.length, caseText.width, caseText.height);
  const caseNote = (
    <p className="basis-full text-zinc-500">
      Case size in millimetres, as each case sits on the pallet: length across the front, width front to back, height standing up.
      {rounded && caseSize ? ` Saved to the nearest millimetre: ${caseSizeLabel(caseSize)}.` : ""}
    </p>
  );
  // The saved pallet in use: the one the current pallet belongs to, or one picked with none open yet.
  const group = pallet ? saved.find((g) => g.pallets.some((p) => p.id === pallet.id)) : saved.find((g) => g.key === picked);
  const run = group && pallet ? sessionsOf(group.pallets).find((x) => x.id === sessionKey(pallet)) : undefined;
  const field = "border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";
  const mmField = `${field} w-20`;
  const button = "border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700";
  const time = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-1 font-medium">Pallet</legend>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Saved pallet these photos belong to"
          value={adding ? NEW : (group?.key ?? "")}
          onChange={(e) => {
            const v = e.target.value;
            setAdding(v === NEW);
            if (v === NEW || v === "") {
              setPicked(null);
              if (v === "") choose(null);
              return;
            }
            const g = saved.find((k) => k.key === v);
            if (!g) return;
            // A session in progress carries on at its next pallet (or its pallet, if it has no photos yet); otherwise wait
            // for "Start a session".
            setPicked(g.key);
            if (g.open) void carryOn(g.open);
            else choose(null);
          }}
          className={`${field} max-w-full`}
        >
          <option value="">No pallet</option>
          {saved.map((g) => (
            <option key={g.key} value={g.key}>
              {g.name} ({FLOW_LABEL[g.flow].toLowerCase()}
              {g.size ? `, ${sizeLabel(g.size, g.layersPlanned)}` : g.layersPlanned ? `, ${g.layersPlanned} layers` : ""}) · {plural(sessionsOf(g.pallets).length, "session")}
            </option>
          ))}
          <option value={NEW}>New pallet…</option>
        </select>
      </div>
      {!adding && group && (
        <div className="flex flex-wrap items-center gap-2">
          {pallet ? (
            <>
              <span>
                <span className="font-medium">Pallet {run ? run.pallets.findIndex((p) => p.id === pallet.id) + 1 : 1}</span> of the session started{" "}
                {time(run?.startedAt ?? pallet.startedAt)}
              </span>
              <button
                type="button"
                onClick={() => void finishAndNext(pallet)}
                disabled={busy}
                title={`Closes this ${group.name} pallet and starts the next one in the same session`}
                className={button}
              >
                Finish this pallet, start the next
              </button>
              <button
                type="button"
                onClick={() => void finishAndNext(pallet, true)}
                disabled={busy}
                title={`Closes this ${group.name} pallet and starts Pallet 1 of a new session`}
                className={button}
              >
                Start a new session
              </button>
            </>
          ) : (
            <>
              {group.caseSize ? (
                <span className="text-zinc-500">Cases {caseSizeLabel(group.caseSize)}</span>
              ) : (
                <CaseSizeFields value={caseText} onChange={setCaseText} className={mmField} />
              )}
              <button
                type="button"
                disabled={busy || (!group.caseSize && !caseSize)}
                onClick={async () => {
                  const made = await start({
                    label: nextLabel(group.name, group.flow),
                    flow: group.flow,
                    layersPlanned: group.layersPlanned,
                    size: group.size,
                    caseSize: group.caseSize ? null : caseSize,
                    patternId: group.patternId,
                  });
                  if (made) setCaseText(EMPTY_CASE_SIZE);
                }}
                className="bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50"
              >
                Start a session of {group.name}
              </button>
              {!group.caseSize && caseNote}
            </>
          )}
          <Link href={`/pallets?name=${encodeURIComponent(group.key)}`} className="text-zinc-400 underline">
            Past sessions
          </Link>
        </div>
      )}
      {!adding && pallet && previous && pallet.id === freshId && (
        <p className="text-zinc-600 dark:text-zinc-400">
          New session started.{" "}
          <button type="button" onClick={() => void goBack()} disabled={busy} className="underline disabled:opacity-50">
            Carry on the session of {previous.label} instead
          </button>
        </p>
      )}
      {adding && (
        <div className="flex flex-wrap items-center gap-2">
          {(["build", "breakdown"] as const).map((f) => (
            <label key={f} className="flex items-center gap-1">
              <input type="radio" name="flow" checked={flow === f} onChange={() => setFlow(f)} />
              {FLOW_LABEL[f]}
            </label>
          ))}
          <input
            aria-label="Pallet name"
            placeholder={`Name, e.g. Line A (or ${flow === "build" ? "OUT" : "IN"})`}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            className={`${field} w-56`}
          />
          <label className="flex items-center gap-1">
            Layers
            <input
              type="number"
              min={1}
              max={50}
              value={layers}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value));
                if (v >= 1 && v <= 50) setLayers(v);
              }}
              className={`${field} w-16`}
            />
          </label>
          <div className="flex basis-full flex-wrap items-center gap-2">
            <CaseSizeFields value={caseText} onChange={setCaseText} className={mmField} />
          </div>
          <button
            type="button"
            onClick={async () => {
              // A typed name gets a timestamp too, so the same name can be used for pallet after pallet.
              if (!caseSize) return;
              const made = await start({ label: label.trim() ? nextLabel(label.trim(), flow) : defaultLabel(flow), flow, layersPlanned: layers, size: null, caseSize });
              if (made) {
                setAdding(false);
                setLabel("");
                setCaseText(EMPTY_CASE_SIZE);
              }
            }}
            disabled={busy || !caseSize}
            className="bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50"
          >
            Save and start the first session
          </button>
          <button type="button" onClick={() => setAdding(false)} className="text-zinc-500 underline">
            Cancel
          </button>
          {caseNote}
          <p className="basis-full text-zinc-500">
            Cases long and wide are read from the layer photos. Layers tells the camera when the pallet is complete.
          </p>
        </div>
      )}
      <p className="text-zinc-600 dark:text-zinc-400">
        {pallet
          ? `Photos are saved as the ${stageOf(kind, pallet.flow)} of ${pallet.label}.`
          : group
            ? `Start a session to save photos to ${group.name}: one pallet, with its own photos and result.`
            : "Photos are saved on their own. Pick or make a pallet to group them."}
      </p>
      {error && <p className="text-red-700 dark:text-red-400">{error}</p>}
    </fieldset>
  );
}
