"use client";

import Link from "next/link";
import { useState } from "react";
import {
  DEFAULT_PROFILE,
  type LineProfile,
  type PlcProfile,
  profileProblem,
  PROTOCOL_NAMES,
  sameLine,
  SIGNALS,
  TAG_INFO,
  TAG_ROLES,
  tagNameProblem,
} from "@/lib/plc/profile";

const field = "rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700";
const primary = "rounded-md bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body as T;
}

const lineScreen = (line: string) => `/line?line=${encodeURIComponent(line)}`;

/** What is being edited: a new profile, or an existing one by id. */
type Editing = { id: string | null; line: string; plc: PlcProfile } | null;

/**
 * Each line's PLC profile: the controller the camera would hand its results to, and the tag map for
 * the handshake. Simulated: the line screen runs a pretend PLC with these tags.
 */
export function Lines({ initial, names }: { initial: LineProfile[]; names: string[] }) {
  const [lines, setLines] = useState<LineProfile[]>(initial);
  const [editing, setEditing] = useState<Editing>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unprofiled = names.filter((n) => !lines.some((l) => sameLine(l.line, n)));

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setLines((await call<{ lines: LineProfile[] }>("/api/lines")).lines);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!editing) return;
    const problem = profileProblem(editing.plc) ?? (editing.line.trim() ? null : "Name the line.");
    if (problem) return setError(problem);
    const body = JSON.stringify({ line: editing.line, plc: editing.plc });
    const ok = await act(() => (editing.id ? call(`/api/lines/${editing.id}`, { method: "PATCH", body }) : call("/api/lines", { method: "POST", body })));
    if (ok) setEditing(null);
  }

  return (
    <section id="lines" aria-labelledby="lines-title" className="panel flex scroll-mt-20 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="lines-title" className="text-xl font-semibold tracking-tight">
          Lines and PLC connections
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          A line is the name its pallets share (&ldquo;Line A&rdquo; for Line A-1222-0915). Give a line a PLC profile and its line screen runs a
          simulated {PROTOCOL_NAMES["ethernet-ip"]} controller: each saved photo goes through the trigger and result handshake with these tags, as
          it would with a real PLC. Nothing here talks to real equipment.
        </p>
      </div>

      {lines.length > 0 && (
        <ul className="flex flex-col divide-y divide-hairline text-sm">
          {lines.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{l.line}</span>{" "}
                <span className="text-zinc-600 dark:text-zinc-400">
                  · {l.plc.controller} at {l.plc.address}, slot {l.plc.slot} · simulated
                </span>
              </span>
              <Link href={lineScreen(l.line)} className="underline">
                Line screen
              </Link>
              <button type="button" disabled={busy} className={button} onClick={() => setEditing({ id: l.id, line: l.line, plc: l.plc })}>
                Edit
              </button>
              {confirming === l.id ? (
                <>
                  <button type="button" disabled={busy} className={`${button} border-red-500 text-red-700 dark:text-red-400`} onClick={() => void act(() => call(`/api/lines/${l.id}`, { method: "DELETE" })).then(() => setConfirming(null))}>
                    Remove {l.line}&apos;s profile
                  </button>
                  <button type="button" className="text-zinc-500 underline" onClick={() => setConfirming(null)}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" disabled={busy} className={button} onClick={() => setConfirming(l.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {lines.length === 0 && !editing && <p className="text-sm text-zinc-500">No line has a PLC profile yet.</p>}

      {!editing && (
        <div>
          <button type="button" className={primary} onClick={() => setEditing({ id: null, line: unprofiled[0] ?? "", plc: DEFAULT_PROFILE })}>
            Add a PLC profile
          </button>
        </div>
      )}

      {editing && (
        <Editor
          value={editing}
          names={unprofiled}
          busy={busy}
          onChange={setEditing}
          onSave={() => void save()}
          onCancel={() => {
            setEditing(null);
            setError(null);
          }}
        />
      )}
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
    </section>
  );
}

function Editor({
  value,
  names,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  value: NonNullable<Editing>;
  names: string[];
  busy: boolean;
  onChange: (e: NonNullable<Editing>) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const plc = value.plc;
  const set = (patch: Partial<PlcProfile>) => onChange({ ...value, plc: { ...plc, ...patch } });
  const num = (s: string) => (s.trim() === "" ? Number.NaN : Number(s));
  return (
    <form
      className="flex flex-col gap-4 rounded-md border border-hairline p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Line
          <input required maxLength={60} list="line-names" value={value.line} placeholder="Line A" onChange={(e) => onChange({ ...value, line: e.target.value })} className={`${field} w-44`} />
          <datalist id="line-names">
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-1">
          Protocol
          <select disabled value={plc.protocol} className={field}>
            <option value="ethernet-ip">{PROTOCOL_NAMES["ethernet-ip"]} (simulated)</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Controller
          <input required maxLength={60} value={plc.controller} onChange={(e) => set({ controller: e.target.value })} className={`${field} w-44`} />
        </label>
        <label className="flex flex-col gap-1">
          IP address
          <input required value={plc.address} inputMode="decimal" onChange={(e) => set({ address: e.target.value })} className={`${field} w-36 font-mono`} />
        </label>
        <label className="flex flex-col gap-1">
          Slot
          <input type="number" min={0} max={16} value={Number.isNaN(plc.slot) ? "" : plc.slot} onChange={(e) => set({ slot: num(e.target.value) })} className={`${field} w-16`} />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Tags</legend>
        <p className="text-zinc-600 dark:text-zinc-400">
          Every tag lives in the PLC, named as in its Studio 5000 project. The camera writes Busy, Done, Result and Heartbeat; the PLC writes Trigger
          and Ack.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {TAG_ROLES.map((role) => {
            const problem = tagNameProblem(plc.tags[role].trim());
            return (
              <label key={role} className="flex flex-col gap-1">
                <span>
                  <span className="capitalize">{role}</span>{" "}
                  <span className="text-zinc-500">
                    {TAG_INFO[role].type}, written by {TAG_INFO[role].writer.toLowerCase() === "plc" ? "the PLC" : "the camera"}
                  </span>
                </span>
                <input
                  value={plc.tags[role]}
                  maxLength={170}
                  spellCheck={false}
                  aria-invalid={problem ? true : undefined}
                  title={problem ? `This name ${problem}.` : TAG_INFO[role].meaning}
                  onChange={(e) => set({ tags: { ...plc.tags, [role]: e.target.value } })}
                  className={`${field} font-mono ${problem ? "border-red-500" : ""}`}
                />
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-medium">Result codes</legend>
        <p className="text-zinc-600 dark:text-zinc-400">The number the camera writes to the Result tag for each verdict. 0 means no result yet.</p>
        <div className="flex flex-wrap gap-3">
          {SIGNALS.map((s) => (
            <label key={s} className="flex items-center gap-2">
              {s}
              <input
                type="number"
                min={1}
                value={Number.isNaN(plc.codes[s]) ? "" : plc.codes[s]}
                onChange={(e) => set({ codes: { ...plc.codes, [s]: num(e.target.value) } })}
                className={`${field} w-20`}
              />
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={primary}>
          {value.id ? "Save changes" : "Save profile"}
        </button>
        <button type="button" disabled={busy} className={button} onClick={() => onChange({ ...value, plc: { ...DEFAULT_PROFILE } })}>
          Reset to the defaults
        </button>
        <button type="button" className="text-zinc-500 underline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
