"use client";

/**
 * Checks saved photos again, here in the browser with the same models and rules as the camera page, and
 * replaces both results: alignment and damage. The photos stay as they are, and the results they replace
 * are kept with the check. A photo whose cases aren't found the same way as before keeps its old result.
 */
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { announceRecheck } from "./recheck-mark";
import type { RecheckInput, RecheckPhoto } from "@/lib/checks/recheck";
import { matchCases } from "@/lib/checks/recheck";
import type { Finding, Verdict } from "@/lib/results/types";
import type { CartonResult } from "@/lib/vision/carton-model";
import { DEFAULT_MARKER_MM } from "@/lib/vision/markers";
import { CartonOverlay } from "../capture/carton-overlay";
import { checkDamage } from "../capture/damage-check";
import { checkPhoto, type PhotoCheck, type SavedNames } from "../capture/photo-check";
import { canvasJpeg, clampArea, damageScores } from "../capture/save";

type Outcome = { was: Verdict; now: Verdict } | "kept";

/** Where each case found sits in the photo, as shares of its size (as saved layouts hold them). */
const areasOf = (result: CartonResult) =>
  result.cartons.map((c) => clampArea({ x: c.box[0] / result.width, y: c.box[1] / result.height, w: (c.box[2] - c.box[0]) / result.width, h: (c.box[3] - c.box[1]) / result.height }));

/**
 * The saved names for a fresh look at a saved photo, matched by where each case is. Without them the
 * fresh look numbers the cases in its own order, and a case found in a different order than before would
 * read as a changed alignment result when nothing moved.
 */
function savedNamesFor(photo: RecheckPhoto): SavedNames | undefined {
  const layout = photo.layout;
  if (!layout) return undefined;
  return (result) => matchCases(layout, areasOf(result))?.map((k) => layout.cases[k].name ?? String(k + 1)) ?? null;
}

/** A picture being drawn off screen, and what to call with it. */
interface Drawing {
  url: string;
  check: PhotoCheck;
  done: (c: HTMLCanvasElement) => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A finding cut to the size the server takes, as the camera page saves it. */
const fit = (f: Finding): Finding => ({ ...f, detail: f.detail.slice(0, 500), ...(f.area ? { area: clampArea(f.area) } : {}), ...(f.spot ? { spot: clampArea(f.spot) } : {}) });

/** A case's name as the saved check calls it, from what this photo's check called it. */
const renamed = (name: string | null, now: string[] | undefined, saved: string[]): string | null => {
  if (name === null) return null;
  const i = now ? now.indexOf(name) : Number(name) - 1;
  return saved[i] ?? name;
};

/**
 * Both new results in the saved check's own order and names, and the picture to draw of them; null when the
 * cases don't match the saved ones.
 */
function resultFor(photo: RecheckPhoto, check: PhotoCheck): { input: RecheckInput; redraw: PhotoCheck } | null {
  const { result } = check;
  if (result.damage.status === "missing") throw new Error("The damage model isn't on this server.");
  if (result.damage.status === "error") throw new Error(`The damage model failed: ${result.damage.message}`);
  if (result.damage.status !== "ran") return null; // no cases found this time
  const to = photo.layout ? matchCases(photo.layout, areasOf(result)) : result.cartons.map((_, i) => i);
  if (!to) return null;
  // Called what the saved check calls them; photos saved before codes number their cases 1, 2, 3.
  const names = to.map((k, i) => (photo.layout ? (photo.layout.cases[k].name ?? String(k + 1)) : (check.names?.[i] ?? String(i + 1))));
  const { damage } = checkDamage(result, check.orientation, check.joined ?? [], (i) => names[i]);
  if (!damage) return null;
  const found = damageScores({ result, damage });
  const { orientation: o } = check;
  const cases: RecheckInput["cases"] = [];
  const scores: RecheckInput["scores"] = [];
  const aligned: RecheckInput["cases"] = [];
  const slots: (number | null)[] = [];
  to.forEach((k, i) => {
    cases[k] = damage.cases[i];
    scores[k] = found[i];
    // What alignment alone said of the case, and its planned slot, as the camera page saves them (layoutOf).
    const mark = o?.marks.find((m) => m.index === i);
    aligned[k] = mark?.verdict ?? null;
    const slot = o?.basis === "layer" ? Number(mark?.text.match(/^Slot (\d+)/)?.[1]) : NaN;
    slots[k] = Number.isInteger(slot) ? slot : null;
  });
  const input: RecheckInput = {
    verdict: damage.verdict,
    summary: damage.summary.slice(0, 1500),
    findings: damage.findings.map(fit),
    cases: photo.layout ? cases : [],
    scores,
    model: result.damage.model,
    // Codes named as the saved check names their cases.
    codes: check.codes ? check.codes.map((c) => ({ ...c, case: renamed(c.case, check.names, names) })) : null,
    codesNote: check.codesNote?.slice(0, 300) ?? null,
    codesUnread: (check.codesUnread ?? []).map((u) => ({ ...u, case: renamed(u.case, check.names, names) })),
    alignment: {
      verdict: o?.verdict ?? null,
      summary: (o?.summary ?? "").slice(0, 1500),
      findings: (o?.findings ?? []).map(fit),
      cases: photo.layout ? aligned : [],
      slots: photo.layout ? slots : [],
      details: {
        basis: o?.basis ?? null,
        markers: check.markers.map((m) => m.id),
        sharpness: check.sharpness,
        measurement: check.measurement
          ? { lengthMm: check.measurement.lengthMm, widthMm: check.measurement.widthMm, resolutionMm: check.measurement.resolutionMm, skew: check.measurement.skew }
          : null,
        note: check.note?.slice(0, 1000) ?? null,
        orientationNote: check.orientationNote?.slice(0, 1000) ?? null,
      },
    },
  };
  // The picture is always drawn again, with both results and the saved check's case names, so it never
  // shows a result the record no longer has.
  return { input, redraw: { ...check, damage, names } };
}

export function RecheckButton({ photos }: { photos: RecheckPhoto[] }) {
  const router = useRouter();
  const [at, setAt] = useState<number | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const stop = useRef(false);
  if (!photos.length) return null;

  async function recheck(photo: RecheckPhoto): Promise<Outcome> {
    const res = await fetch(`/api/checks/${photo.id}/photo`);
    if (!res.ok) throw new Error(`A photo couldn't be loaded (the server answered ${res.status}).`);
    const blob = await res.blob();
    const made = resultFor(
      photo,
      await checkPhoto(blob, { kind: photo.kind, markerMm: photo.markerMm ?? DEFAULT_MARKER_MM, layer: photo.layer ?? 1, savedNames: savedNamesFor(photo) }),
    );
    if (!made) return "kept";
    const form = new FormData();
    form.set("record", JSON.stringify(made.input));
    const check = made.redraw;
    const url = URL.createObjectURL(blob);
    const canvas = await new Promise<HTMLCanvasElement>((done) => setDrawing({ url, check, done }));
    const found = await canvasJpeg(canvas);
    setDrawing(null);
    URL.revokeObjectURL(url);
    if (found) form.set("found", found, "found.jpg");
    const sent = await fetch(`/api/checks/${photo.id}`, { method: "PATCH", body: form });
    const body = (await sent.json().catch(() => ({}))) as { verdict?: Verdict; before?: Verdict; error?: string };
    if (sent.status === 409) return "kept";
    if (!sent.ok || !body.verdict || !body.before) throw new Error(body.error ?? `The server answered ${sent.status}.`);
    return { was: body.before, now: body.verdict };
  }

  async function run() {
    stop.current = false;
    setError(null);
    setOutcomes(null);
    const done: Outcome[] = [];
    try {
      for (const [i, photo] of photos.entries()) {
        if (stop.current) break;
        setAt(i);
        // Its step in the verification list shows a green border while it is checked.
        announceRecheck(photo.id);
        done.push(await recheck(photo));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The check failed. Try again.");
    }
    announceRecheck(null);
    setDrawing(null);
    setAt(null);
    setOutcomes(done);
    router.refresh();
  }

  const kept = outcomes?.filter((o) => o === "kept").length ?? 0;
  const changed = outcomes?.filter((o) => o !== "kept" && o.was !== o.now) ?? [];
  const cleared = changed.filter((o) => o !== "kept" && o.now === "pass").length;
  return (
    <div className="flex flex-col gap-1 text-sm" data-recheck>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void run()} disabled={at !== null} className="border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700">
          Re-check
        </button>
        {at === null ? (
          <span className="text-zinc-500">
            Runs the current alignment and damage checks on {photos.length === 1 ? "the saved photo" : `all ${photos.length} saved photos`} and
            replaces both results. The results before are kept with each check.
          </span>
        ) : (
          <>
            <span role="status">
              Checking photo {at + 1} of {photos.length}…
            </span>
            <button type="button" onClick={() => (stop.current = true)} className="text-zinc-500 underline">
              Stop
            </button>
          </>
        )}
      </div>
      {outcomes && (
        <p role="status">
          {plural(outcomes.length - kept, "photo")} checked again: {changed.length ? `${changed.length} changed result, ${cleared} of them now pass` : "no result changed"}.
          {kept > 0 && ` ${plural(kept, "photo")} kept the old result, because the cases weren't found the same way as before.`}
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      {drawing && (
        <div aria-hidden className="pointer-events-none fixed left-0 top-0 -z-50 w-px overflow-hidden opacity-0">
          <CartonOverlay key={drawing.url} url={drawing.url} check={drawing.check} label="" onDrawn={drawing.done} plain />
        </div>
      )}
    </div>
  );
}
